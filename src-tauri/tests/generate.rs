//! Writing generated rows for real (see `common`): in batches, as parameters, all in one
//! transaction that a stop or a refused row rolls back (ANG-108).

mod common;

use std::sync::Arc;
use std::time::Duration;

use angkordb_lib::db::generator::{GenerateJob, run};
use angkordb_lib::db::session::Session;
use angkordb_lib::models::generator::{GenerateRequest, GenerateState};
use common::{Scratch, open_or_skip, run_all};

const SEED: &str = "CREATE TABLE orders (id bigint PRIMARY KEY, label text);
    INSERT INTO orders SELECT g, 'o' || g FROM generate_series(1, 1000) g;
    CREATE TABLE order_items (
      order_id bigint NOT NULL REFERENCES orders (id),
      line_no smallint NOT NULL,
      product_sku text NOT NULL,
      qty integer NOT NULL CHECK (qty > 0),
      unit_price numeric(12, 2) NOT NULL,
      note text,
      PRIMARY KEY (order_id, line_no)
    );";

fn request(columns: &[&str], rows: Vec<Vec<Option<String>>>) -> GenerateRequest {
    GenerateRequest {
        schema: "public".into(),
        table: "order_items".into(),
        columns: columns.iter().map(|c| (*c).to_owned()).collect(),
        rows,
    }
}

fn some(text: impl ToString) -> Option<String> {
    Some(text.to_string())
}

/// `count` rows for order_items: every order gets `count / 1000` lines, so the key never repeats.
fn items(count: usize) -> GenerateRequest {
    request(
        &[
            "order_id",
            "line_no",
            "product_sku",
            "qty",
            "unit_price",
            "note",
        ],
        (0..count)
            .map(|i| {
                vec![
                    some(i % 1000 + 1),
                    some(i / 1000 + 1),
                    some(format!("sku-{i}")),
                    some(1 + i % 9),
                    some("12.50"),
                    if i % 4 == 0 { None } else { some("n") },
                ]
            })
            .collect(),
    )
}

async fn count(session: &Session, table: &str) -> i64 {
    let meta = session.meta().await.unwrap();
    meta.query_one(&format!("SELECT count(*) FROM {table}"), &[])
        .await
        .unwrap()
        .get(0)
}

#[tokio::test]
async fn ten_thousand_rows_with_valid_parents_are_written_and_kept() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "wr_ten_thousand").await;
    let session = scratch.open().await;
    run_all(&session, SEED, &[]).await.unwrap();

    let job = GenerateJob::new(10_000);
    let result = run(&session, &job, "t", &items(10_000)).await;
    job.finish(result);

    let status = job.snapshot();
    assert_eq!(status.state, GenerateState::Done, "{status:?}");
    assert_eq!((status.rows_total, status.rows_written), (10_000, 10_000));
    assert_eq!(status.table.as_deref(), Some("public.order_items"));
    assert_eq!(count(&session, "order_items").await, 10_000);

    // Values are cast to the column's type, NULL stays NULL, every order_id has its parent.
    let meta = session.meta().await.unwrap();
    let row = meta
        .query_one(
            "SELECT count(*) FILTER (WHERE note IS NULL), sum(unit_price)::text,
                    count(*) FILTER (WHERE o.id IS NULL)
               FROM order_items i LEFT JOIN orders o ON o.id = i.order_id",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(row.get::<_, i64>(0), 2_500);
    assert_eq!(row.get::<_, String>(1), "125000.00");
    assert_eq!(row.get::<_, i64>(2), 0);
    drop(meta);

    session.close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn a_stop_midway_leaves_the_table_unchanged() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "wr_stop").await;
    let session = Arc::new(scratch.open().await);
    // Each batch takes at least 50 ms, so the stop arrives while the run is on its way.
    run_all(
        &session,
        &format!(
            "{SEED}
             CREATE FUNCTION slow() RETURNS trigger LANGUAGE plpgsql AS
               $$ BEGIN PERFORM pg_sleep(0.05); RETURN NULL; END $$;
             CREATE TRIGGER slow AFTER INSERT ON order_items
               FOR EACH STATEMENT EXECUTE FUNCTION slow();"
        ),
        &[],
    )
    .await
    .unwrap();

    let job = Arc::new(GenerateJob::new(20_000));
    let task = {
        let job = Arc::clone(&job);
        let session = Arc::clone(&session);
        tokio::spawn(async move {
            let result = run(&session, &job, "t", &items(20_000)).await;
            job.finish(result);
        })
    };
    // Wait until rows have gone in (inside the transaction), then stop.
    let mut seen = 0;
    for _ in 0..2_000 {
        seen = job.snapshot().rows_written;
        if seen > 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    assert!(seen > 0, "no batch went in before the stop");
    assert_eq!(job.snapshot().state, GenerateState::Running);
    job.cancel();
    task.await.unwrap();

    let status = job.snapshot();
    assert_eq!(status.state, GenerateState::Cancelled, "{status:?}");
    assert_eq!(status.rows_written, 0);
    assert_eq!(count(&session, "order_items").await, 0);

    Arc::into_inner(session).unwrap().close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn a_row_the_server_refuses_fails_the_run_and_keeps_nothing() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "wr_refused").await;
    let session = scratch.open().await;
    run_all(&session, SEED, &[]).await.unwrap();

    let mut bad = items(3_000);
    // In the third batch: a quantity the check refuses.
    bad.rows[2_500][3] = some(0);
    let job = GenerateJob::new(3_000);
    let result = run(&session, &job, "t", &bad).await;
    job.finish(result);
    let status = job.snapshot();
    assert_eq!(status.state, GenerateState::Failed);
    assert_eq!(status.rows_written, 0);
    let message = status.error.unwrap().message;
    assert!(message.contains("order_items_qty_check"), "{message}");
    assert_eq!(count(&session, "order_items").await, 0);

    // A key that is there already: also refused, and what was in the table stays.
    run_all(
        &session,
        "INSERT INTO order_items VALUES (1, 1, 'x', 1, 1, NULL)",
        &[],
    )
    .await
    .unwrap();
    let job = GenerateJob::new(1_000);
    let result = run(&session, &job, "t", &items(1_000)).await;
    job.finish(result);
    let status = job.snapshot();
    assert_eq!(status.state, GenerateState::Failed);
    assert!(
        status.error.unwrap().message.contains("duplicate key"),
        "a repeated key is reported as one"
    );
    assert_eq!(count(&session, "order_items").await, 1);

    // A parent that is not there.
    let mut orphan = items(10);
    for row in &mut orphan.rows {
        row[1] = some(7);
    }
    orphan.rows[3][0] = some(99_999);
    let result = run(&session, &GenerateJob::new(10), "t", &orphan).await;
    let message = angkordb_lib::error::AppErrorPayload::from(&result.unwrap_err()).message;
    assert!(message.contains("foreign key"), "{message}");
    assert_eq!(count(&session, "order_items").await, 1);

    session.close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn a_request_that_cannot_be_written_is_refused_before_anything_is_sent() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "wr_requests").await;
    let session = scratch.open().await;
    run_all(
        &session,
        &format!(
            "{SEED}
             CREATE VIEW items_view AS SELECT * FROM order_items;
             CREATE TABLE doubled (n int, twice int GENERATED ALWAYS AS (n * 2) STORED);"
        ),
        &[],
    )
    .await
    .unwrap();

    let refuse = |request: GenerateRequest| {
        let session = &session;
        async move {
            let job = GenerateJob::new(0);
            let error = run(session, &job, "t", &request).await.unwrap_err();
            error.to_string()
        }
    };
    let one = |columns: &[&str], row: Vec<Option<String>>| request(columns, vec![row]);

    assert!(
        refuse(one(&["nope"], vec![some(1)]))
            .await
            .contains("has no column \"nope\"")
    );
    assert!(
        refuse(one(&["qty", "qty"], vec![some(1), some(2)]))
            .await
            .contains("listed twice")
    );
    assert!(
        refuse(request(&["qty", "line_no"], vec![vec![some(1)]]))
            .await
            .contains("Row 1 has 1 values for 2 columns")
    );
    assert!(
        refuse(request(&[], vec![vec![]]))
            .await
            .contains("at least one column")
    );
    assert!(
        refuse(request(&["qty"], vec![]))
            .await
            .contains("no rows to write")
    );
    let too_many = request(&["qty"], (0..100_001).map(|_| vec![some(1)]).collect());
    assert!(refuse(too_many).await.contains("At most 100000 rows"));

    let mut view = one(&["qty"], vec![some(1)]);
    view.table = "items_view".into();
    assert!(refuse(view).await.contains("is not a table"));
    let mut generated = one(&["twice"], vec![some(1)]);
    generated.table = "doubled".into();
    assert!(refuse(generated).await.contains("is generated"));
    let mut missing = one(&["qty"], vec![some(1)]);
    missing.table = "no_such_table".into();
    assert!(refuse(missing).await.contains("There is no table"));
    assert_eq!(count(&session, "order_items").await, 0);

    session.close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn values_are_parameters_so_quotes_and_backslashes_are_stored_as_they_are() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "wr_literals").await;
    let session = scratch.open().await;
    run_all(
        &session,
        "CREATE TYPE mood AS ENUM ('sad', 'happy');
         CREATE TABLE t (
           id serial PRIMARY KEY, s text, m mood, tags text[], j jsonb, d date,
           ts timestamptz, u uuid, b boolean, f double precision
         );",
        &[],
    )
    .await
    .unwrap();

    let nasty = "'); DROP TABLE t; -- \\' \\\\ \" é ក";
    let rows = vec![
        vec![
            some(nasty),
            some("happy"),
            some("{\"a b\",\"c\\\"d\",NULL}"),
            some("{\"id\":1,\"tags\":[\"x\"]}"),
            some("2026-02-28"),
            some("2026-02-28 10:30:00+00"),
            some("0f8fad5b-d9cb-469f-a165-70867728950e"),
            some("true"),
            some("1.5"),
        ],
        vec![None, None, None, None, None, None, None, None, None],
    ];
    let request = GenerateRequest {
        schema: "public".into(),
        table: "t".into(),
        columns: ["s", "m", "tags", "j", "d", "ts", "u", "b", "f"]
            .iter()
            .map(|c| (*c).to_owned())
            .collect(),
        rows,
    };
    let job = GenerateJob::new(2);
    let result = run(&session, &job, "t", &request).await;
    job.finish(result);
    let status = job.snapshot();
    assert_eq!(status.state, GenerateState::Done, "{status:?}");

    let meta = session.meta().await.unwrap();
    let first = meta
        .query_one(
            "SELECT s, m::text, cardinality(tags), j->>'id', d::text, b, f FROM t ORDER BY id LIMIT 1",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(first.get::<_, String>(0), nasty);
    assert_eq!(first.get::<_, String>(1), "happy");
    assert_eq!(first.get::<_, i32>(2), 3);
    assert_eq!(first.get::<_, String>(3), "1");
    assert_eq!(first.get::<_, String>(4), "2026-02-28");
    assert!(first.get::<_, bool>(5));
    assert_eq!(first.get::<_, f64>(6), 1.5);
    let nulls = meta
        .query_one(
            "SELECT count(*) FROM t WHERE s IS NULL AND m IS NULL AND ts IS NULL",
            &[],
        )
        .await
        .unwrap();
    assert_eq!(nulls.get::<_, i64>(0), 1);
    drop(meta);

    session.close().await;
    scratch.drop_it(&admin).await;
}
