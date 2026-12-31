//! Fill-in fields (ANG-203): `:name` in a query, against a database of its own.

mod common;

use std::sync::Arc;

use angkordb_lib::db::estimate::estimate_writes;
use angkordb_lib::db::explain::explain;
use angkordb_lib::db::fields::fields_of;
use angkordb_lib::db::query::{run_with_fields, tab_transaction};
use angkordb_lib::db::session::Session;
use angkordb_lib::error::AppErrorPayload;
use angkordb_lib::models::estimate::EstimateOutcome;
use angkordb_lib::models::explain::ExplainOutcome;
use angkordb_lib::models::fields::FieldValue;
use angkordb_lib::models::query::{StatementOutcome, TxState};
use common::{Scratch, open_or_skip, run_all};

const SETUP: &str = r"
CREATE TYPE mood AS ENUM ('sad', 'ok');
CREATE DOMAIN age AS int CHECK (VALUE > 0);
CREATE TABLE person (id int PRIMARY KEY, name text, born date, mood mood, age age, tags text[],
                     about jsonb, ok bool, seen timestamptz);
INSERT INTO person SELECT g, 'n' || g, '2026-01-01'::date + g, 'ok', g, '{a,b}', '{}', true, now()
  FROM generate_series(1, 100) g;
ANALYZE person;
";

type Given<'a> = &'a [(&'a str, Option<&'a str>)];

fn values(given: Given) -> Vec<FieldValue> {
    given
        .iter()
        .map(|(name, value)| FieldValue {
            name: (*name).to_owned(),
            value: value.map(str::to_owned),
        })
        .collect()
}

async fn last(session: &Session, sql: &str, given: Given<'_>) -> StatementOutcome {
    let mut run = run_with_fields(session, "t", sql, &values(given))
        .await
        .unwrap();
    run.statements.pop().unwrap().outcome
}

async fn cells(session: &Session, sql: &str, given: Given<'_>) -> Vec<Vec<Option<String>>> {
    match last(session, sql, given).await {
        StatementOutcome::Rows { rows, .. } => rows,
        other => panic!("{sql}: {other:?}"),
    }
}

async fn one(session: &Session, sql: &str, given: Given<'_>) -> Option<String> {
    cells(session, sql, given).await.remove(0).remove(0)
}

async fn refused(session: &Session, sql: &str, given: Given<'_>) -> (AppErrorPayload, Option<u32>) {
    match last(session, sql, given).await {
        StatementOutcome::Error { error, offset } => (error, offset),
        other => panic!("{sql}: {other:?}"),
    }
}

fn at(sql: &str, word: &str) -> Option<u32> {
    let before = &sql[..sql.find(word).unwrap()];
    Some(u32::try_from(before.encode_utf16().count()).unwrap())
}

#[tokio::test]
async fn values_reach_the_server_as_they_are() {
    let Some(dev) = open_or_skip().await else {
        return;
    };
    let db = Scratch::create(&dev, "fields").await;
    let session = db.open().await;
    run_all(&session, SETUP, &[]).await.unwrap();

    for value in [
        "O'Brien",
        "'; DROP TABLE person; --",
        r"back\slash \' \\",
        "$1 :a $$ /* \"",
        "",
        " two\nlines\t",
        "ឈ្មោះ 😀",
        "NULL",
    ] {
        let got = one(&session, "SELECT :a::text", &[("a", Some(value))]).await;
        assert_eq!(got.as_deref(), Some(value));
        // The other way to run it: no rows, so the values are bound.
        last(
            &session,
            "UPDATE person SET name = :a WHERE id = :id",
            &[("a", Some(value)), ("id", Some("7"))],
        )
        .await;
        let kept = one(
            &session,
            "SELECT name FROM person WHERE id = :id",
            &[("id", Some("7"))],
        )
        .await;
        assert_eq!(kept.as_deref(), Some(value));
    }
    assert_eq!(
        one(&session, "SELECT count(*) FROM person", &[])
            .await
            .as_deref(),
        Some("100")
    );

    // NULL is not the text NULL, and an old-style setting doesn't change what a value is.
    let sql = "SELECT :a::text IS NULL";
    assert_eq!(
        one(&session, sql, &[("a", None)]).await.as_deref(),
        Some("true")
    );
    run_all(&session, "SELECT 1", &[]).await.unwrap();
    let old = "SET standard_conforming_strings = off; SELECT :a::text";
    assert_eq!(
        one(&session, old, &[("a", Some(r"\' x"))]).await.as_deref(),
        Some(r"\' x")
    );

    // The same name is the same thing, in one statement and in the next.
    let twice = "SELECT 1; SELECT date_trunc(:u, seen) IS NOT NULL, count(*) FROM person GROUP BY date_trunc(:u, seen);
                 SELECT :u::text";
    assert_eq!(
        one(&session, twice, &[("u", Some("year"))])
            .await
            .as_deref(),
        Some("year")
    );

    // Every kind of statement.
    let id = &[("id", Some("3"))];
    let rows = cells(
        &session,
        "DELETE FROM person WHERE id = :id RETURNING id, ok",
        id,
    )
    .await;
    assert_eq!(rows, [[Some("3".to_owned()), Some("true".to_owned())]]);
    for (sql, count) in [
        ("DELETE FROM person WHERE id < :id", 2),
        ("INSERT INTO person (id) VALUES (:id)", 1),
        (
            "CREATE TABLE copied AS SELECT * FROM person WHERE id = :id",
            1,
        ),
    ] {
        match last(&session, sql, id).await {
            StatementOutcome::Command { affected, .. } => assert_eq!(affected, count, "{sql}"),
            other => panic!("{sql}: {other:?}"),
        }
    }
    let plan = one(&session, "EXPLAIN SELECT * FROM person WHERE id = :id", id).await;
    assert!(plan.unwrap().contains("person"));
    assert_eq!(
        cells(
            &session,
            "SELECT id FROM person WHERE id = ANY(:ids) ORDER BY 1",
            &[("ids", Some("{10,11}"))]
        )
        .await
        .len(),
        2
    );
    // Nothing is left behind.
    assert_eq!(
        one(
            &session,
            "SELECT count(*) FROM pg_prepared_statements WHERE name LIKE 'angkordb%'",
            &[]
        )
        .await
        .as_deref(),
        Some("0")
    );

    errors(&session).await;
    transactions(&session).await;
    types(&session).await;
    drop(session);
    db.drop_it(&dev).await;
}

/// The field at fault is named, and the position is in the text that was written.
async fn errors(session: &Session) {
    let sql = "SELECT 'ឈ😀', id FROM person WHERE name <> :other_name AND id = :id";
    let bad = &[("other_name", Some("x")), ("id", Some("abc"))];
    let (error, offset) = refused(session, sql, bad).await;
    assert_eq!(
        error.message,
        "The value of :id is refused: invalid input syntax for type integer: \"abc\""
    );
    assert_eq!(offset, at(sql, ":id"));

    let sql = "UPDATE person SET mood = :mood WHERE name = :name";
    let (error, offset) =
        refused(session, sql, &[("name", Some("x")), ("mood", Some("glad"))]).await;
    assert!(
        error
            .message
            .starts_with("The value of :mood is refused: invalid input value for enum"),
        "{error:?}"
    );
    assert_eq!(offset, at(sql, ":mood"));

    let sql = "SELECT :long_name::text, nope FROM person";
    let (error, offset) = refused(session, sql, &[("long_name", None)]).await;
    assert!(
        error.message.contains("\"nope\" does not exist"),
        "{error:?}"
    );
    assert_eq!(offset, at(sql, "nope"));

    let (error, _) = refused(session, "SELECT 1 WHERE :day IS NULL", &[("day", None)]).await;
    assert_eq!(
        error.message,
        "could not determine data type of parameter :day"
    );
    assert!(error.hint.unwrap().contains(":day::date"));

    let (error, _) = refused(session, "SELECT :a, :b", &[("a", None)]).await;
    assert_eq!(error.message, "Fill in :b first.");
    // Without any value it is sent as it is: only a query tab has fields.
    let (error, _) = refused(session, "SELECT :a", &[]).await;
    assert!(error.message.contains("syntax error"), "{error:?}");
}

async fn transactions(session: &Session) {
    // A failure inside a transaction leaves it to the person, and the next one works again.
    let sql = "BEGIN; INSERT INTO person (id) VALUES (:id); SELECT 1 / :zero::int";
    let given = &[("id", Some("5000")), ("zero", Some("0"))];
    let (error, _) = refused(session, sql, given).await;
    assert_eq!(error.message, "division by zero");
    let status = tab_transaction(session, "t").await.unwrap();
    assert_eq!(status.state, TxState::Failed);
    let after = "ROLLBACK; SELECT count(*) FROM person WHERE id = :id";
    assert_eq!(one(session, after, given).await.as_deref(), Some("0"));
}

async fn types(session: &Session) {
    let client = session.meta().await.unwrap();
    let sql = "-- 😀 :no\nSELECT * FROM person WHERE id = :id AND born > :born AND mood = :mood AND age = :age
                 AND ok = :ok AND seen < :seen AND about @> :about AND name LIKE :name;
               SELECT :id, broken FROM nowhere; SELECT :later::uuid";
    let found = fields_of(&client, sql).await.unwrap();
    let seen: Vec<(&str, &str)> = found
        .iter()
        .map(|f| {
            (
                f.name.as_str(),
                f.field_type.as_ref().map_or("?", |t| t.type_name.as_str()),
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            ("id", "integer"),
            ("born", "date"),
            ("mood", "mood"),
            ("age", "integer"),
            ("ok", "boolean"),
            ("seen", "timestamp with time zone"),
            ("about", "jsonb"),
            ("name", "text"),
            ("later", "uuid"),
        ]
    );
    assert_eq!(found[2].field_type.as_ref().unwrap().choices, ["sad", "ok"]);
    assert_eq!(found[0].uses.len(), 2);
    assert_eq!(Some(found[0].uses[0]), at(sql, ":id"));
    let half = fields_of(&client, "SELECT * FROM person WHERE id = :id AND")
        .await
        .unwrap();
    assert_eq!((half.len(), &half[0].field_type), (1, &None));

    // A table that someone holds is not waited for.
    let mut other = session.meta().await.unwrap();
    let holds = other.transaction().await.unwrap();
    holds.batch_execute("LOCK TABLE person").await.unwrap();
    let start = std::time::Instant::now();
    let locked = fields_of(&client, "SELECT * FROM person WHERE id = :id")
        .await
        .unwrap();
    assert_eq!(locked[0].field_type, None);
    assert!(start.elapsed().as_secs() < 2);
    holds.rollback().await.unwrap();
}

#[tokio::test]
async fn estimates_and_plans_have_the_values_too() {
    let Some(dev) = open_or_skip().await else {
        return;
    };
    let db = Scratch::create(&dev, "fields2").await;
    let session = Arc::new(db.open().await);
    run_all(&session, SETUP, &[]).await.unwrap();
    let given = values(&[("max", Some("21")), ("name", Some("n'1"))]);

    let sql = "DELETE FROM person WHERE id < :max";
    let found = estimate_writes(
        Arc::clone(&session),
        "t".into(),
        vec![sql.into()],
        given.clone(),
    )
    .await;
    let EstimateOutcome::Rows { targets, .. } = &found[0].outcome else {
        panic!("{found:?}")
    };
    assert!((15.0..=25.0).contains(&targets[0].rows), "{targets:?}");

    let run = explain(&session, "t", sql, true, &given).await.unwrap();
    assert!(
        matches!(run.outcome, ExplainOutcome::Plan { .. }),
        "{run:?}"
    );
    assert_eq!(
        one(&session, "SELECT count(*) FROM person", &[])
            .await
            .as_deref(),
        Some("100")
    );
    let wrong = explain(&session, "t", sql, false, &values(&[("max", Some("x"))]))
        .await
        .unwrap();
    let ExplainOutcome::Error { error, offset } = wrong.outcome else {
        panic!("{wrong:?}")
    };
    assert!(
        error.message.starts_with("The value of :max is refused"),
        "{error:?}"
    );
    assert_eq!(offset, at(sql, ":max"));

    drop(session);
    db.drop_it(&dev).await;
}
