//! Looking for a value in every column of a schema, for real (see `common`): text, numbers,
//! uuids, enums, domains and json, case, the cap, tables that can't be read in time, and stopping.

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use angkordb_lib::db::session::Session;
use angkordb_lib::db::value_search::{self, ValueSearchJob};
use angkordb_lib::models::value_search::{
    SkipReason, TableMatch, ValueMatch, ValueSearchRequest, ValueSearchState, ValueSearchStatus,
};
use common::{Scratch, open_or_skip, run_all};

const SETUP: &str = r#"
CREATE TYPE mood AS ENUM ('happy', 'sad');
CREATE DOMAIN code AS varchar(10);
CREATE EXTENSION IF NOT EXISTS citext;
CREATE TABLE people (
  id int PRIMARY KEY, email citext, name text, mood mood, code code, age int,
  balance numeric(10, 2), score float8, ref uuid, profile jsonb, note text, is_admin boolean
);
INSERT INTO people VALUES
  (1, 'Dara@Example.com', 'Dara Sok', 'happy', 'AB-1', 30, 12.50, 4.75,
   '5b1f6a1c-0b57-4c31-9a77-2f5c1fd0a111', '{"nick": "dara", "tags": ["a"]}',
   'call dara tomorrow', true),
  (2, 'sok@example.com', 'Sok', 'sad', 'AB-2', 42, 1234.00, 2.5, NULL,
   '{"nick": "sok"}', NULL, false);
CREATE TABLE orders (a int, b int, buyer_email text, PRIMARY KEY (a, b));
INSERT INTO orders VALUES (1, 1, 'dara@example.com'), (1, 2, 'sok@example.com'), (42, 7, 'x');
CREATE TABLE nokey (v text);
INSERT INTO nokey VALUES ('dara@example.com');
CREATE TABLE lots (v text);
INSERT INTO lots SELECT 'x' FROM generate_series(1, 1500);
CREATE TABLE flags (b boolean);
"#;

fn request(value: &str, mode: ValueMatch, case_sensitive: bool) -> ValueSearchRequest {
    ValueSearchRequest {
        schema: "public".into(),
        value: value.into(),
        mode,
        case_sensitive,
        include_json: false,
        tables: Vec::new(),
        table_timeout_ms: None,
    }
}

async fn search(
    session: &Session,
    request: &ValueSearchRequest,
) -> Result<ValueSearchStatus, angkordb_lib::error::AppError> {
    let job = ValueSearchJob::new(format!("test-search-{}", uuid::Uuid::new_v4()));
    let result = value_search::run(session, &job, request).await;
    job.finish(match &result {
        Ok(()) => Ok(()),
        Err(e) => Err(angkordb_lib::error::AppError::Internal(e.message())),
    });
    result.map(|()| job.snapshot())
}

fn found<'a>(status: &'a ValueSearchStatus, table: &str) -> &'a TableMatch {
    status
        .matches
        .iter()
        .find(|m| m.table == table)
        .unwrap_or_else(|| {
            let names: Vec<_> = status.matches.iter().map(|m| m.table.as_str()).collect();
            panic!("{table} is not in {names:?}")
        })
}

fn tables(status: &ValueSearchStatus) -> Vec<&str> {
    let mut names: Vec<_> = status.matches.iter().map(|m| m.table.as_str()).collect();
    names.sort_unstable();
    names
}

fn columns(m: &TableMatch) -> Vec<&str> {
    m.columns.iter().map(|c| c.column.as_str()).collect()
}

async fn scratch(admin: &Session, label: &str) -> (Scratch, Session) {
    let db = Scratch::create(admin, label).await;
    let session = db.open().await;
    run_all(&session, SETUP, &[]).await.unwrap();
    (db, session)
}

#[tokio::test]
async fn a_word_is_found_in_every_table_and_the_case_option_is_respected() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_words").await;

    // Whatever the case: the citext column, the text column of orders and the table without key.
    let status = search(
        &session,
        &request("dara@example.com", ValueMatch::Exact, false),
    )
    .await
    .unwrap();
    assert_eq!(status.state, ValueSearchState::Done);
    assert_eq!(tables(&status), ["nokey", "orders", "people"]);
    let people = found(&status, "people");
    assert_eq!(columns(people), ["email"]);
    assert_eq!((people.rows, people.more), (1, false));
    assert_eq!(people.key_columns, ["id"]);
    assert_eq!(people.sample[0].key, [Some("1".to_owned())]);
    assert_eq!(people.sample[0].cells[0].column, "email");
    assert_eq!(people.sample[0].cells[0].value, "Dara@Example.com");
    let orders = found(&status, "orders");
    assert_eq!(orders.key_columns, ["a", "b"]);
    assert_eq!(
        orders.sample[0].key,
        [Some("1".to_owned()), Some("1".to_owned())]
    );
    let nokey = found(&status, "nokey");
    assert!(nokey.key_columns.is_empty() && nokey.sample[0].key.is_empty());

    // Case matters when asked: the citext cell is `Dara@Example.com`.
    let strict = search(
        &session,
        &request("dara@example.com", ValueMatch::Exact, true),
    )
    .await
    .unwrap();
    assert_eq!(tables(&strict), ["nokey", "orders"]);

    // Inside a cell, without the json column unless asked.
    let inside = search(&session, &request("DARA", ValueMatch::Contains, false))
        .await
        .unwrap();
    assert_eq!(columns(found(&inside, "people")), ["email", "name", "note"]);
    assert_eq!(tables(&inside), ["nokey", "orders", "people"]);
    let mut with_json = request("DARA", ValueMatch::Contains, false);
    with_json.include_json = true;
    let all = search(&session, &with_json).await.unwrap();
    assert_eq!(
        columns(found(&all, "people")),
        ["email", "name", "profile", "note"]
    );

    // Only the tables asked.
    let mut one = request("dara@example.com", ValueMatch::Exact, false);
    one.tables = vec!["orders".into()];
    let only = search(&session, &one).await.unwrap();
    assert_eq!(tables(&only), ["orders"]);
    assert_eq!(only.tables_total, 1);

    drop(session);
    db.drop_it(&admin).await;
}

#[tokio::test]
async fn numbers_uuids_enums_and_domains_are_compared_as_what_they_are() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_types").await;

    // 42: the integer columns, never a text column that merely contains 42.
    let status = search(&session, &request("42", ValueMatch::Exact, true))
        .await
        .unwrap();
    assert_eq!(tables(&status), ["orders", "people"]);
    assert_eq!(columns(found(&status, "people")), ["age"]);
    assert_eq!(columns(found(&status, "orders")), ["a"]);
    assert_eq!(
        found(&status, "orders").sample[0].key,
        [Some("42".to_owned()), Some("7".to_owned())]
    );

    // 12.5 is the numeric 12.50; 4.75 is a float; a fraction is not an integer.
    let numeric = search(&session, &request(" 12.5 ", ValueMatch::Exact, true))
        .await
        .unwrap();
    assert_eq!(columns(found(&numeric, "people")), ["balance"]);
    let float = search(&session, &request("4.75", ValueMatch::Exact, true))
        .await
        .unwrap();
    assert_eq!(columns(found(&float, "people")), ["score"]);

    let uuid = search(
        &session,
        &request(
            "5B1F6A1C-0B57-4C31-9A77-2F5C1FD0A111",
            ValueMatch::Exact,
            true,
        ),
    )
    .await
    .unwrap();
    assert_eq!(tables(&uuid), ["people"]);
    assert_eq!(columns(found(&uuid, "people")), ["ref"]);

    let mood = search(&session, &request("happy", ValueMatch::Exact, true))
        .await
        .unwrap();
    assert_eq!(columns(found(&mood, "people")), ["mood"]);
    let domain = search(&session, &request("AB-2", ValueMatch::Exact, true))
        .await
        .unwrap();
    assert_eq!(columns(found(&domain, "people")), ["code"]);
    assert_eq!(
        found(&domain, "people").sample[0].key,
        [Some("2".to_owned())]
    );

    drop(session);
    db.drop_it(&admin).await;
}

#[tokio::test]
async fn a_table_with_many_hits_is_capped_and_one_without_a_fitting_column_is_skipped() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_cap").await;

    let mut lots = request("x", ValueMatch::Exact, true);
    lots.tables = vec!["lots".into()];
    let status = search(&session, &lots).await.unwrap();
    let m = found(&status, "lots");
    assert_eq!((m.rows, m.more, m.sample.len()), (1_000, true, 20));
    assert_eq!(m.columns[0].rows, 1_000);

    // A boolean-only table has nowhere to look.
    let mut flags = request("42", ValueMatch::Exact, true);
    flags.tables = vec!["flags".into()];
    let none = search(&session, &flags).await.unwrap();
    assert_eq!((none.tables_total, none.skipped.len()), (0, 1));
    assert_eq!(none.skipped[0].reason, SkipReason::NoColumn);
    assert!(none.matches.is_empty());

    // A schema that doesn't exist is an empty search, not an error.
    let mut missing = request("x", ValueMatch::Exact, true);
    missing.schema = "no_such_schema".into();
    let empty = search(&session, &missing).await.unwrap();
    assert_eq!(empty.state, ValueSearchState::Done);
    assert_eq!(empty.tables_total, 0);

    drop(session);
    db.drop_it(&admin).await;
}

#[tokio::test]
async fn bad_values_are_refused_and_a_hostile_one_is_only_data() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_bad").await;

    for value in ["", "   ", "a\0b"] {
        let error = search(&session, &request(value, ValueMatch::Exact, true))
            .await
            .unwrap_err();
        assert_eq!(error.code(), "VALIDATION", "{value:?}");
    }
    let attack = "'; DROP TABLE people; --";
    let status = search(&session, &request(attack, ValueMatch::Contains, false))
        .await
        .unwrap();
    assert!(status.matches.is_empty() && status.problems.is_empty());
    let client = session.meta().await.unwrap();
    let count: i64 = client
        .query_one("SELECT count(*) FROM people", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(count, 2);

    drop(client);
    drop(session);
    db.drop_it(&admin).await;
}

/// Hold a lock on `lots`, so a search of it waits for the table.
async fn lock_lots(session: &Session) -> Arc<tokio_postgres::Client> {
    let locker = session.tab_client("locker").await.unwrap();
    locker
        .batch_execute("BEGIN; LOCK TABLE lots IN ACCESS EXCLUSIVE MODE")
        .await
        .unwrap();
    locker
}

#[tokio::test]
async fn a_table_that_takes_too_long_is_reported_and_the_search_goes_on() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_timeout").await;
    let locker = lock_lots(&session).await;

    let mut slow = request("dara", ValueMatch::Contains, false);
    slow.tables = vec!["lots".into(), "people".into()];
    slow.table_timeout_ms = Some(200);
    let started = Instant::now();
    let status = search(&session, &slow).await.unwrap();
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(status.state, ValueSearchState::Done);
    assert_eq!(tables(&status), ["people"]);
    assert_eq!((status.tables_done, status.tables_total), (2, 2));
    assert_eq!(status.problems.len(), 1);
    assert_eq!(status.problems[0].table, "lots");
    assert!(status.problems[0].timed_out);

    locker.batch_execute("ROLLBACK").await.unwrap();
    session.close_tab("locker").await;
    drop(session);
    db.drop_it(&admin).await;
}

#[tokio::test]
async fn stopping_interrupts_the_table_it_is_on() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let (db, session) = scratch(&admin, "vs_stop").await;
    let locker = lock_lots(&session).await;
    let session = Arc::new(session);

    let mut slow = request("x", ValueMatch::Exact, true);
    slow.tables = vec!["lots".into(), "people".into()];
    // A minute per table: only stopping ends this soon.
    slow.table_timeout_ms = Some(60_000);
    let job = Arc::new(ValueSearchJob::new("test-stop".into()));
    let task = {
        let (session, job) = (Arc::clone(&session), Arc::clone(&job));
        tokio::spawn(async move {
            let result = value_search::run(&session, &job, &slow).await;
            job.finish(result);
        })
    };
    // Wait until it is on the locked table.
    for _ in 0..100 {
        if job.snapshot().current.is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(job.snapshot().current.as_deref(), Some("public.lots"));
    tokio::time::sleep(Duration::from_millis(200)).await;

    let stopped = Instant::now();
    job.cancel();
    session.cancel_tab(job.tab()).await.unwrap();
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("the search stops")
        .unwrap();
    assert!(stopped.elapsed() < Duration::from_secs(3));
    let status = job.snapshot();
    assert_eq!(status.state, ValueSearchState::Cancelled);
    // The interrupted table is not a "problem", and the next table was not read.
    assert!(status.problems.is_empty());
    assert!(status.matches.is_empty());
    assert!(status.current.is_none());

    locker.batch_execute("ROLLBACK").await.unwrap();
    session.close_tab("locker").await;
    drop(session);
    db.drop_it(&admin).await;
}

#[tokio::test]
async fn a_row_comes_with_fields_to_know_it_by() {
    let Some(dev) = open_or_skip().await else {
        return;
    };
    let (scratch, db) = scratch(&dev, "search_about").await;
    let about = |status: &ValueSearchStatus, table: &str, row: usize| -> Vec<(String, String)> {
        let found = status.matches.iter().find(|m| m.table == table).unwrap();
        let fields = found.sample[row].about.iter();
        fields
            .map(|c| (c.column.clone(), c.value.clone()))
            .collect()
    };
    let pair = |a: &str, b: &str| (a.to_owned(), b.to_owned());

    let found = search(&db, &request("sok@", ValueMatch::Contains, false))
        .await
        .unwrap();
    // The email is what was found, so the name leads; then the others in their order.
    assert_eq!(
        about(&found, "people", 0),
        [
            pair("name", "Sok"),
            pair("mood", "sad"),
            pair("code", "AB-2")
        ]
    );
    // The key is shown anyway, and there is nothing else.
    assert_eq!(about(&found, "orders", 0), []);
    let number = search(&db, &request("42", ValueMatch::Exact, false))
        .await
        .unwrap();
    assert_eq!(about(&number, "orders", 0), [pair("buyer_email", "x")]);
    // A NULL (`note`) is left out, and so are json and what was found.
    assert_eq!(about(&number, "people", 0)[0], pair("name", "Sok"));

    // What the role may not read is left out, and said to be that.
    let role = format!("angkordb_test_search_{}", std::process::id());
    let set_role = async |sql: String| db.meta().await.unwrap().batch_execute(&sql).await;
    let seen = match set_role(format!("CREATE ROLE {role}; SET ROLE {role}")).await {
        Ok(()) => search(&db, &request("sok", ValueMatch::Contains, false)).await,
        Err(e) => Err(e.into()),
    };
    let _ = set_role(format!("RESET ROLE; DROP ROLE IF EXISTS {role}")).await;
    let seen = seen.unwrap();
    assert_eq!(seen.tables_total, 0);
    assert!(!seen.skipped.is_empty());
    assert!(
        seen.skipped
            .iter()
            .all(|s| s.reason == SkipReason::NotAllowed)
    );
    db.close().await;
    scratch.drop_it(&dev).await;
}
