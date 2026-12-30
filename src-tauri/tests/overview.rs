//! What the home screen says about a database, in a scratch database of its own.

mod common;

use std::time::Duration;

use angkordb_lib::db::overview;
use angkordb_lib::models::schema::ObjectKind;
use common::{Scratch, open_or_skip};

#[tokio::test]
async fn an_empty_database_then_its_largest_tables_and_its_size() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "overview").await;
    let session = scratch.open().await;

    let empty = overview::tables(&session.meta().await.unwrap(), 5)
        .await
        .unwrap();
    assert_eq!((empty.count, empty.largest.len()), (0, 0));

    session
        .meta()
        .await
        .unwrap()
        .batch_execute(
            "CREATE SCHEMA sales;
             CREATE TABLE public.small (id int PRIMARY KEY);
             INSERT INTO public.small SELECT generate_series(1, 10);
             CREATE TABLE sales.big (id int PRIMARY KEY, note text);
             INSERT INTO sales.big SELECT n, repeat('x', 200) FROM generate_series(1, 5000) n;
             CREATE MATERIALIZED VIEW sales.copy AS SELECT id FROM sales.big;
             CREATE VIEW sales.look AS SELECT id FROM sales.big;
             ANALYZE;
             CREATE TABLE public.never_analyzed (id int);",
        )
        .await
        .unwrap();

    // One of them is being altered: that must not keep the home screen waiting.
    let busy = session.tab_client("altering").await.unwrap();
    busy.batch_execute("BEGIN; LOCK TABLE sales.big IN ACCESS EXCLUSIVE MODE")
        .await
        .unwrap();
    let client = session.meta().await.unwrap();
    let found = tokio::time::timeout(Duration::from_secs(3), overview::tables(&client, 2))
        .await
        .expect("it waited for the lock")
        .unwrap();
    busy.batch_execute("ROLLBACK").await.unwrap();

    assert_eq!(found.count, 5);
    let names: Vec<_> = found
        .largest
        .iter()
        .map(|t| (t.schema.as_str(), t.name.as_str(), t.kind))
        .collect();
    assert_eq!(
        names,
        [
            ("sales", "big", ObjectKind::Table),
            ("sales", "copy", ObjectKind::MaterializedView)
        ]
    );
    assert_eq!(found.largest[0].row_estimate, Some(5000.0));
    // Close to the exact size, which also counts the free space map.
    let exact: f64 = client
        .query_one("SELECT pg_total_relation_size('sales.big')::float8", &[])
        .await
        .unwrap()
        .get(0);
    let off = (found.largest[0].bytes - exact).abs() / exact;
    assert!(
        off < 0.1,
        "{} is not close to {exact}",
        found.largest[0].bytes
    );
    drop(client);

    let health = overview::health(&mut session.meta().await.unwrap())
        .await
        .unwrap();
    assert!(health.size_bytes.unwrap() > exact);
    assert!(health.connections >= 1, "{health:?}");
    // The time limit was for that one question only.
    let limit: String = session
        .meta()
        .await
        .unwrap()
        .query_one("SHOW statement_timeout", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(limit, "0");

    session.close().await;
    drop(busy);
    scratch.drop_it(&admin).await;
}
