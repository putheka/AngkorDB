//! About how many rows a write would touch, against a real server (see `common`): the number, the
//! cascades, and above all that finding it out changes nothing (ANG-189).

mod common;

use std::sync::Arc;
use std::time::{Duration, Instant};

use angkordb_lib::db::estimate::estimate_writes;
use angkordb_lib::db::query::run_script;
use angkordb_lib::db::session::Session;
use angkordb_lib::models::estimate::{CascadeTable, EstimateOutcome, WriteTarget};
use angkordb_lib::models::query::{StatementOutcome, TxState};
use common::{Scratch, open_or_skip, run_all};

const TAB: &str = "t";

async fn ask(session: &Arc<Session>, sql: &str) -> EstimateOutcome {
    let mut found = estimate_writes(
        Arc::clone(session),
        TAB.to_owned(),
        vec![sql.to_owned()],
        vec![],
    )
    .await;
    assert_eq!(found.len(), 1, "{sql}");
    found.remove(0).outcome
}

async fn rows(session: &Arc<Session>, sql: &str) -> (Vec<WriteTarget>, Vec<CascadeTable>) {
    match ask(session, sql).await {
        EstimateOutcome::Rows { targets, cascades } => (targets, cascades),
        EstimateOutcome::Unknown { reason } => panic!("{sql}: {reason}"),
    }
}

async fn reason(session: &Arc<Session>, sql: &str) -> String {
    match ask(session, sql).await {
        EstimateOutcome::Unknown { reason } => reason,
        known => panic!("{sql}: {known:?}"),
    }
}

/// The first value of the last statement.
async fn value(session: &Session, sql: &str) -> String {
    let run = run_script(session, TAB, sql).await.unwrap();
    match &run.statements.last().unwrap().outcome {
        StatementOutcome::Rows { rows, .. } => rows[0][0].clone().unwrap_or_default(),
        other => panic!("{sql}: {other:?}"),
    }
}

async fn run(session: &Session, sql: &str) -> TxState {
    let run = run_script(session, TAB, sql).await.unwrap();
    if let StatementOutcome::Error { error, .. } = &run.statements.last().unwrap().outcome {
        panic!("{sql}: {error:?}");
    }
    run.transaction.state
}

const SHOP: &str = "
    CREATE TABLE users (id int PRIMARY KEY, active bool);
    CREATE TABLE orders (id int PRIMARY KEY, user_id int REFERENCES users ON DELETE CASCADE);
    CREATE TABLE items (id int PRIMARY KEY, order_id int REFERENCES orders ON DELETE CASCADE);
    CREATE TABLE notes (id int PRIMARY KEY, order_id int REFERENCES orders ON DELETE SET NULL);
    CREATE TABLE tree (id int PRIMARY KEY, parent int REFERENCES tree ON DELETE CASCADE);
    CREATE TABLE never_counted (id int);
    CREATE TABLE days (day int PRIMARY KEY) PARTITION BY RANGE (day);
    CREATE TABLE days_1 PARTITION OF days FOR VALUES FROM (0) TO (100);
    CREATE TABLE days_2 PARTITION OF days FOR VALUES FROM (100) TO (200);
    CREATE TABLE day_notes (day int REFERENCES days ON DELETE CASCADE) PARTITION BY RANGE (day);
    CREATE TABLE day_notes_1 PARTITION OF day_notes FOR VALUES FROM (0) TO (200);
    CREATE VIEW active_users AS SELECT * FROM users WHERE active;
    INSERT INTO users SELECT i, i <= 900 FROM generate_series(1, 1000) i;
    INSERT INTO orders SELECT i, i FROM generate_series(1, 1000) i;
    INSERT INTO days SELECT i FROM generate_series(0, 199) i;
    ANALYZE;
";

#[tokio::test]
async fn it_says_how_many_rows_and_which_tables_lose_some_too() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "est_rows").await;
    let session = Arc::new(scratch.open().await);
    run_all(&session, SHOP, &[]).await.unwrap();
    let table = |name: &str| CascadeTable {
        schema: "public".into(),
        table: name.into(),
    };

    let (targets, cascades) = rows(&session, "DELETE FROM users").await;
    assert_eq!(
        targets,
        [WriteTarget {
            schema: "public".into(),
            table: "users".into(),
            deletes: true,
            rows: 1000.0,
            total: Some(1000.0),
        }]
    );
    // Through `orders` to `items`; `notes` only loses a value.
    assert_eq!(cascades, [table("items"), table("orders")]);

    // Only the rows that match, and nothing else goes with an update.
    let (targets, cascades) = rows(&session, "UPDATE users SET active = true WHERE active").await;
    assert!((800.0..=1000.0).contains(&targets[0].rows), "{targets:?}");
    assert!(!targets[0].deletes);
    assert_eq!(cascades, []);

    // Through a view, the table behind it; in a WITH; and a table that points at itself.
    let (targets, _) = rows(&session, "DELETE FROM active_users WHERE id = 1").await;
    assert_eq!((targets[0].table.as_str(), targets[0].rows), ("users", 1.0));
    let (targets, _) = rows(
        &session,
        "WITH gone AS (DELETE FROM orders WHERE id < 0 RETURNING *) SELECT count(*) FROM gone",
    )
    .await;
    assert_eq!(targets[0].table, "orders");
    let (_, cascades) = rows(&session, "DELETE FROM tree WHERE id = 1").await;
    assert_eq!(cascades, [table("tree")]);

    // A partitioned table is one table with the rows of all its parts.
    let (targets, cascades) = rows(&session, "DELETE FROM days").await;
    assert_eq!(targets.len(), 1);
    assert_eq!(
        (targets[0].table.as_str(), targets[0].rows, targets[0].total),
        ("days", 200.0, Some(200.0))
    );
    assert_eq!(cascades, [table("day_notes")]);

    // Never counted: no total is made up.
    let (targets, _) = rows(&session, "DELETE FROM never_counted").await;
    assert_eq!(targets[0].total, None);

    // The tab's own names: a temporary table, and its search path.
    run(
        &session,
        "CREATE TEMP TABLE scratchpad AS SELECT 1 AS a; CREATE SCHEMA other;
         CREATE TABLE other.users (id int); SET search_path = other",
    )
    .await;
    let (targets, _) = rows(&session, "DELETE FROM scratchpad").await;
    assert_eq!(targets[0].table, "scratchpad");
    let (targets, _) = rows(&session, "DELETE FROM users").await;
    assert_eq!(targets[0].schema, "other");

    // What can't be planned says why.
    assert!(
        reason(&session, "DELETE FROM nowhere")
            .await
            .contains("\"nowhere\" does not exist")
    );
    assert!(
        !reason(&session, "DELETE FROM users WHERE id = $1")
            .await
            .is_empty()
    );

    session.close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn finding_out_changes_nothing() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "est_safe").await;
    let session = Arc::new(scratch.open().await);
    // A trigger that writes, and a function that says it only computes but writes through another:
    // the planner calls that one while planning.
    run_all(
        &session,
        "CREATE TABLE t (id int);
         CREATE TABLE log (what text);
         INSERT INTO t SELECT generate_series(1, 100);
         ANALYZE t;
         CREATE FUNCTION note() RETURNS trigger LANGUAGE plpgsql AS
           $$ BEGIN INSERT INTO log VALUES ('trigger'); RETURN NULL; END $$;
         CREATE TRIGGER t_note AFTER DELETE OR UPDATE ON t FOR EACH STATEMENT EXECUTE FUNCTION note();
         CREATE FUNCTION writes() RETURNS int LANGUAGE plpgsql VOLATILE AS
           $$ BEGIN INSERT INTO log VALUES ('function'); RETURN 5; END $$;
         CREATE FUNCTION sneaky() RETURNS int LANGUAGE plpgsql IMMUTABLE AS
           $$ BEGIN RETURN writes(); END $$",
        &[],
    )
    .await
    .unwrap();
    let state = "SELECT (SELECT count(*) FROM t) || '/' || (SELECT count(*) FROM log)";

    for inside in [false, true] {
        if inside {
            assert_eq!(
                run(&session, "BEGIN; CREATE TABLE mine (a int)").await,
                TxState::Open
            );
        }
        let (targets, _) = rows(&session, "DELETE FROM t").await;
        assert_eq!(targets[0].rows, 100.0);
        let refused = reason(&session, "DELETE FROM t WHERE id > sneaky()").await;
        assert!(refused.contains("read-only transaction"), "{refused}");
        // Two statements hidden as one are not sent as two.
        estimate_writes(
            Arc::clone(&session),
            TAB.into(),
            vec!["DELETE FROM t; DELETE FROM t".into()],
            vec![],
        )
        .await;
        assert_eq!(value(&session, state).await, "100/0", "inside: {inside}");
        // The tab can still write, with its own timeout, and its transaction is as it was.
        assert_eq!(value(&session, "SHOW transaction_read_only").await, "off");
        assert_eq!(value(&session, "SHOW statement_timeout").await, "0");
    }
    assert_eq!(
        run(&session, "INSERT INTO mine VALUES (1)").await,
        TxState::Open
    );
    assert_eq!(run(&session, "COMMIT").await, TxState::Idle);
    assert_eq!(value(&session, "SELECT count(*) FROM mine").await, "1");

    // A failed transaction stays failed until the person ends it.
    let _ = run_script(&session, TAB, "BEGIN; SELECT 1/0")
        .await
        .unwrap();
    assert!(
        reason(&session, "DELETE FROM t")
            .await
            .contains("Roll it back")
    );
    assert_eq!(run(&session, "ROLLBACK").await, TxState::Idle);

    session.close().await;
    scratch.drop_it(&admin).await;
}

#[tokio::test]
async fn a_slow_answer_is_given_up_and_never_mixes_with_a_run() {
    let Some(admin) = open_or_skip().await else {
        return;
    };
    let scratch = Scratch::create(&admin, "est_slow").await;
    let session = Arc::new(scratch.open().await);
    run_all(
        &session,
        "CREATE TABLE t (id int); INSERT INTO t VALUES (1);
         CREATE FUNCTION slow() RETURNS int LANGUAGE plpgsql IMMUTABLE AS
           $$ BEGIN PERFORM pg_sleep(30); RETURN 1; END $$",
        &[],
    )
    .await
    .unwrap();
    run(&session, "SELECT 1").await;

    let started = Instant::now();
    let slow = reason(&session, "DELETE FROM t WHERE id = slow()").await;
    assert!(slow.contains("too long"), "{slow}");
    assert!(
        started.elapsed() < Duration::from_millis(1500),
        "{:?}",
        started.elapsed()
    );

    // Locked by someone else: the same, not a wait.
    let other = session.meta().await.unwrap();
    other
        .batch_execute("BEGIN; LOCK TABLE t IN ACCESS EXCLUSIVE MODE")
        .await
        .unwrap();
    let started = Instant::now();
    assert!(reason(&session, "DELETE FROM t").await.contains("too long"));
    assert!(started.elapsed() < Duration::from_millis(1500));
    other.batch_execute("ROLLBACK").await.unwrap();

    // Approved while the estimate is still being made: the write waits for its end, then stays.
    let (_, _) = tokio::join!(ask(&session, "DELETE FROM t WHERE id = slow()"), async {
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(
            run(&session, "INSERT INTO t VALUES (2)").await,
            TxState::Idle
        );
    });
    assert_eq!(value(&session, "SELECT count(*) FROM t").await, "2");

    session.close().await;
    scratch.drop_it(&admin).await;
}
