//! What is in a column (ANG-177), against a database of its own and the seeded one.

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use angkordb_lib::db::column_summary::{column_statistics, summarize};
use angkordb_lib::db::session::Session;
use angkordb_lib::error::AppError;
use angkordb_lib::models::column_summary::{ColumnSummary, ExactSummary, NoStatistics};
use angkordb_lib::models::rows::{Filter, FilterOp};
use common::{Scratch, open_or_skip};

const SETUP: &str = r#"
CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');
CREATE DOMAIN small AS int CHECK (VALUE < 1000);
CREATE TABLE "Odd t" (
    n int, amount numeric(12,2), ratio float8, d date, at timestamptz, plain timestamp,
    name text, "Na""me" varchar(20), code char(3), flag bool, mood mood, small small, id uuid, j json, jb jsonb,
    b bytea, tags text[], span int4range, ip inet, pt point, took interval, clock time, cash money,
    x xml, empty text
);
INSERT INTO "Odd t"
SELECT g, g / 4.0, CASE g WHEN 1 THEN 'NaN'::float8 WHEN 2 THEN 'Infinity' ELSE g END,
       CASE g WHEN 1 THEN '-infinity'::date ELSE '2026-01-01'::date + g END, now() - g * interval '1 hour',
       '2026-01-01'::timestamp + g * interval '1 minute',
       CASE WHEN g % 4 = 0 THEN NULL WHEN g % 4 = 1 THEN 'often' ELSE 'v' || g END,
       'O''Brien "' || (g % 3), 'abc', g % 5 = 0, (ARRAY['sad','ok','happy'])[1 + g % 3]::mood, g % 7,
       md5(g::text)::uuid, '{"a":1}', jsonb_build_object('g', g % 2), decode(md5(g::text), 'hex'),
       ARRAY['a', 'b'], int4range(g, g + 5), '10.0.0.1'::inet + g, point(g, g), g * interval '1 min',
       '00:00'::time + g * interval '1 min', g::numeric::money, '<a/>'::xml, NULL
  FROM generate_series(1, 400) g;
CREATE VIEW v AS SELECT n FROM "Odd t";
CREATE TABLE nothing (a int, b json);
CREATE TABLE parted (id int, at date) PARTITION BY RANGE (at);
CREATE TABLE parted_1 PARTITION OF parted FOR VALUES FROM ('2026-01-01') TO ('2027-01-01');
INSERT INTO parted SELECT g, '2026-01-01'::date + g % 300 FROM generate_series(1, 100) g;
"#;

async fn sql(session: &Session, text: &str) {
    let client = session.meta().await.unwrap();
    client.batch_execute(text).await.unwrap();
}

async fn exact(session: &Session, table: &str, column: &str, filters: &[Filter]) -> ColumnSummary {
    let client = session.meta().await.unwrap();
    match summarize(&client, "public", table, column, filters, None, 20_000).await {
        Ok(ExactSummary::Done { summary }) => summary,
        other => panic!("{table}.{column}: {other:?}"),
    }
}

async fn known(session: &Session, table: &str, column: &str) -> ColumnSummary {
    let client = session.meta().await.unwrap();
    let found = column_statistics(&client, "public", table, column)
        .await
        .unwrap_or_else(|e| panic!("{table}.{column}: {e:?}"));
    found
        .summary
        .unwrap_or_else(|| panic!("{table}.{column}: {:?}", found.missing))
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

#[tokio::test]
async fn every_type_has_a_summary_and_the_estimate_agrees_with_the_count() {
    let Some(dev) = open_or_skip().await else {
        return;
    };
    let db = Scratch::create(&dev, "summary").await;
    let session = db.open().await;
    sql(&session, SETUP).await;

    // Before the first ANALYZE there is nothing to know, and never for a view.
    let client = session.meta().await.unwrap();
    let missing = |table: &'static str, column: &'static str| {
        let client = &client;
        async move {
            column_statistics(client, "public", table, column)
                .await
                .unwrap()
                .missing
        }
    };
    assert_eq!(
        missing("Odd t", "n").await,
        Some(NoStatistics::NeverAnalyzed)
    );
    assert_eq!(missing("v", "n").await, Some(NoStatistics::View));
    sql(&session, "ANALYZE").await;
    assert_eq!(missing("nothing", "a").await, Some(NoStatistics::Unknown));

    // 400 rows are all in the sample, so what Postgres knows is what is there.
    for column in [
        "n", "amount", "ratio", "d", "at", "plain", "name", "Na\"me", "code", "flag", "mood",
        "small", "id", "j", "jb", "b", "tags", "span", "ip", "pt", "took", "clock", "cash", "x",
        "empty",
    ] {
        let counted = exact(&session, "Odd t", column, &[]).await;
        assert_eq!(counted.rows, Some(400.0), "{column}");
        let estimate = known(&session, "Odd t", column).await;
        assert!(near(estimate.null_share, counted.null_share), "{column}");
        // json, point and xml can't be told apart, so Postgres doesn't count them.
        if let Some(distinct) = estimate.distinct {
            assert_eq!(Some(distinct), counted.distinct, "{column}");
        }
        let has_axis = matches!(
            column,
            "n" | "amount" | "ratio" | "d" | "at" | "plain" | "small"
        );
        assert_eq!(counted.histogram.is_some(), has_axis, "{column}");
        assert_eq!(estimate.histogram.is_some(), has_axis, "{column}");
        if let (Some(a), Some(b)) = (&estimate.histogram, &counted.histogram) {
            assert_eq!(a.kind, b.kind);
            // The bounds are 1% of the rows apart: next to an infinite one, that is how far off it is.
            let width = b.to - b.from;
            let far = (a.from - b.from).abs().max((a.to - b.to).abs());
            assert!(far <= width * 0.011, "{column}: {a:?} {b:?}");
            // NaN and infinity are nowhere on the axis.
            let off = if column == "ratio" {
                0.005
            } else if column == "d" {
                0.0025
            } else {
                0.0
            };
            let sum: f64 = b.bars.iter().sum();
            assert!(near(sum, 1.0 - off), "{column}: {sum}");
            for (x, y) in a.bars.iter().zip(&b.bars) {
                assert!((x - y).abs() < 0.02, "{column}: {a:?} {b:?}");
            }
        }
        if has_axis || column == "mood" {
            assert_eq!(estimate.smallest, counted.smallest, "{column}");
            assert_eq!(estimate.largest, counted.largest, "{column}");
        }
    }

    let name = exact(&session, "Odd t", "name", &[]).await;
    assert!(near(name.null_share, 0.25));
    assert_eq!(name.distinct, Some(201.0));
    assert_eq!(name.common.len(), 1, "the others are there once");
    assert_eq!(name.common[0].text, "often");
    assert!(near(name.common[0].share, 0.25));
    assert_eq!(
        known(&session, "Odd t", "name").await.common[0].text,
        "often"
    );
    let flag = known(&session, "Odd t", "flag").await;
    assert_eq!(flag.common[0].text, "false");
    // An enum goes by its own order, not by the alphabet.
    let mood = exact(&session, "Odd t", "mood", &[]).await;
    assert_eq!(mood.smallest.as_deref(), Some("sad"));
    assert_eq!(mood.largest.as_deref(), Some("happy"));
    let empty = exact(&session, "Odd t", "empty", &[]).await;
    assert_eq!((empty.null_share, empty.distinct), (1.0, Some(0.0)));
    assert_eq!((empty.smallest, empty.common.len()), (None, 0));

    // A table without rows, and one that is only its partitions.
    let nothing = exact(&session, "nothing", "a", &[]).await;
    assert_eq!((nothing.rows, nothing.null_share), (Some(0.0), 0.0));
    assert_eq!(nothing.histogram, None);
    assert_eq!(exact(&session, "parted", "id", &[]).await.rows, Some(100.0));
    assert_eq!(known(&session, "parted", "id").await.distinct, Some(100.0));
    assert_eq!(exact(&session, "v", "n", &[]).await.rows, Some(400.0));

    // The count follows the filter, also one that was typed, which can only read.
    let some = [Filter {
        column: "n".into(),
        op: FilterOp::Le,
        values: vec!["10".into()],
    }];
    let few = exact(&session, "Odd t", "n", &some).await;
    assert_eq!((few.rows, few.largest.as_deref()), (Some(10.0), Some("10")));
    let one = summarize(
        &client,
        "public",
        "Odd t",
        "n",
        &some,
        Some("n = 3 -- three"),
        9_000,
    )
    .await
    .unwrap();
    let ExactSummary::Done { summary } = one else {
        panic!("{one:?}")
    };
    let bars = summary.histogram.unwrap().bars;
    assert_eq!((summary.rows, bars), (Some(1.0), vec![1.0]));
    let writes = "nextval('s') > 0";
    sql(&session, "CREATE SEQUENCE s").await;
    let refused = summarize(&client, "public", "Odd t", "n", &[], Some(writes), 9_000).await;
    assert!(refused.is_err(), "{refused:?}");
    let unknown = column_statistics(&client, "public", "Odd t", "nope").await;
    assert!(
        matches!(unknown, Err(AppError::Validation(_))),
        "{unknown:?}"
    );

    drop(client);
    drop(session);
    db.drop_it(&dev).await;
}

#[tokio::test]
async fn a_big_table_answers_at_once_and_a_count_can_be_ended() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    let client = session.meta().await.unwrap();
    let start = Instant::now();
    let found = column_statistics(&client, "public", "metrics_big", "value")
        .await
        .unwrap();
    let took = start.elapsed();
    assert!(took < Duration::from_millis(500), "{took:?}");
    assert!(found.summary.is_some_and(|s| s.histogram.is_some()));

    let late = summarize(&client, "public", "metrics_big", "value", &[], None, 20).await;
    assert_eq!(late.unwrap(), ExactSummary::TimedOut);
    // The client is as it was: no transaction, and no limit.
    client.batch_execute("BEGIN; COMMIT").await.unwrap();
    let limit = client
        .query_one("SHOW statement_timeout", &[])
        .await
        .unwrap();
    assert_ne!(limit.get::<_, String>(0), "20ms");
    drop(client);

    let session = Arc::new(session);
    let other = Arc::clone(&session);
    let count = tokio::spawn(async move {
        let client = other.tab_client("summary:1").await.unwrap();
        let slow = Some("pg_sleep(0.01) IS NOT NULL");
        summarize(&client, "public", "metrics_big", "id", &[], slow, 30_000).await
    });
    tokio::time::sleep(Duration::from_millis(400)).await;
    assert!(session.cancel_tab("summary:1").await.unwrap());
    assert_eq!(count.await.unwrap().unwrap(), ExactSummary::Stopped);
}
