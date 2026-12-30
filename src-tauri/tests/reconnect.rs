//! A connection that looks open and is dead (the laptop slept, the Wi-Fi changed) is found and
//! replaced before it is used. The test puts a TCP proxy between the app and the database and
//! freezes it: connections made before stay open and say nothing, as after a sleep; connections
//! made after work.

mod common;

use std::time::{Duration, Instant};

use angkordb_lib::db::config::pg_config;
use angkordb_lib::db::query::run_script;
use angkordb_lib::db::session::Session;
use angkordb_lib::models::query::TxState;
use common::{DEV_PASSWORD, dev_config, open_or_skip};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

struct Proxy {
    port: u16,
    freeze: watch::Sender<u64>,
    down: watch::Sender<bool>,
}

impl Proxy {
    /// Forward to the dev database.
    async fn start() -> Self {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let (freeze, watching) = watch::channel(0u64);
        let (down, stopped) = watch::channel(false);
        let target = dev_config().port;
        tokio::spawn(async move {
            while let Ok((mut client, _)) = listener.accept().await {
                if *stopped.borrow() {
                    continue;
                }
                let epoch = *watching.borrow();
                let mut stopping = stopped.clone();
                let mut frozen = watching.clone();
                tokio::spawn(async move {
                    let Ok(mut server) = TcpStream::connect(("127.0.0.1", target)).await else {
                        return;
                    };
                    tokio::select! {
                        // Down: the sockets close, as when the server stops.
                        () = async { stopping.wait_for(|down| *down).await.map(drop).unwrap_or(()) } => {}
                        _ = tokio::io::copy_bidirectional(&mut client, &mut server) => {}
                        () = async {
                            while frozen.changed().await.is_ok() {
                                if *frozen.borrow() > epoch {
                                    return;
                                }
                            }
                            std::future::pending::<()>().await;
                        } => {
                            // Frozen: nothing more is passed on, and the sockets stay open.
                            std::future::pending::<()>().await;
                        }
                    }
                });
            }
        });
        Self { port, freeze, down }
    }

    /// The server stops: every connection closes and new ones are refused, until it is back.
    fn set_down(&self, down: bool) {
        self.down.send_replace(down);
    }

    /// The connections made so far stop answering; new ones work.
    fn freeze(&self) {
        self.freeze.send_modify(|epoch| *epoch += 1);
    }
}

async fn through(proxy: &Proxy) -> Option<Session> {
    open_or_skip().await?;
    let mut config = dev_config();
    config.host = "127.0.0.1".into();
    config.port = proxy.port;
    Some(Session::open(config, Some(DEV_PASSWORD)).await.unwrap())
}

#[tokio::test]
async fn a_dead_pooled_connection_is_replaced_before_it_is_used() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    session.set_idle_check(Duration::ZERO);
    let one: i32 = session
        .meta()
        .await
        .unwrap()
        .query_one("SELECT 1", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(one, 1);
    assert_eq!(session.health().reconnects, 0);

    proxy.freeze();
    let started = Instant::now();
    let client = session.meta().await.unwrap();
    let took = started.elapsed();
    let answer: i32 = client.query_one("SELECT 2", &[]).await.unwrap().get(0);
    assert_eq!(answer, 2, "the connection handed out is a working one");
    // It waited for the check to give up (2 s), not for a TCP timeout.
    assert!(
        took >= Duration::from_millis(1500) && took < Duration::from_secs(6),
        "{took:?}"
    );
    let health = session.health();
    assert_eq!((health.reconnecting, health.reconnects), (false, 1));
    drop(client);

    // The new connection is a good one and needs no more waiting.
    let started = Instant::now();
    let again: i32 = session
        .meta()
        .await
        .unwrap()
        .query_one("SELECT 3", &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(again, 3);
    assert!(started.elapsed() < Duration::from_millis(1500));
    assert_eq!(session.health().reconnects, 1);
    session.close().await;
}

#[tokio::test]
async fn a_query_tab_gets_a_new_connection_too() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    session.set_idle_check(Duration::ZERO);
    let first = session.tab_client("tab").await.unwrap();
    first.batch_execute("SELECT 1").await.unwrap();

    proxy.freeze();
    let started = Instant::now();
    let second = session.tab_client("tab").await.unwrap();
    assert!(started.elapsed() < Duration::from_secs(6));
    assert!(
        !std::sync::Arc::ptr_eq(&first, &second),
        "the dead connection was kept"
    );
    let answer: i32 = second.query_one("SELECT 5", &[]).await.unwrap().get(0);
    assert_eq!(answer, 5);
    assert_eq!(session.health().reconnects, 1);
    // A tab that is fine keeps its connection.
    let third = session.tab_client("tab").await.unwrap();
    assert!(std::sync::Arc::ptr_eq(&second, &third));
    session.close().await;
}

#[tokio::test]
async fn a_transaction_lost_to_a_new_connection_is_reported_once() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    session.set_idle_check(Duration::ZERO);
    let begun = run_script(&session, "tab", "BEGIN").await.unwrap();
    assert_eq!(begun.transaction.state, TxState::Open);
    assert!(!begun.transaction.lost);

    proxy.freeze();
    // The tab's connection is replaced; what it had open went with it.
    let after = run_script(&session, "tab", "SELECT 1").await.unwrap();
    assert_eq!(after.transaction.state, TxState::Idle);
    assert!(after.transaction.lost, "the lost transaction was not said");

    // Said once: the run after it is an ordinary one.
    let next = run_script(&session, "tab", "SELECT 2").await.unwrap();
    assert!(!next.transaction.lost);
    session.close().await;
}

#[tokio::test]
async fn replacing_a_connection_with_no_transaction_says_nothing() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    session.set_idle_check(Duration::ZERO);
    run_script(&session, "tab", "SELECT 1").await.unwrap();
    proxy.freeze();
    let after = run_script(&session, "tab", "SELECT 2").await.unwrap();
    assert!(!after.transaction.lost);
    session.close().await;
}

#[tokio::test]
async fn a_connection_used_a_moment_ago_is_not_checked() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    session.set_idle_check(Duration::from_secs(3600));
    let _ = session.meta().await.unwrap();
    proxy.freeze();
    // No check, so no wait, and no pretending it is fine: the dead one is simply handed out
    // (what the idle limit is for: a connection used just now is not asked again).
    let started = Instant::now();
    let _client = session.meta().await.unwrap();
    assert!(started.elapsed() < Duration::from_millis(500));
    assert_eq!(session.health().reconnects, 0);
    session.close().await;
}

#[tokio::test]
async fn a_check_finds_a_dead_connection_however_recently_it_was_used() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    // As the status bar does it: so often that the idle limit is never reached.
    session.set_idle_check(Duration::from_secs(3600));
    session.check().await.unwrap();
    proxy.freeze();
    session.check().await.unwrap();
    let health = session.health();
    assert_eq!((health.reconnecting, health.reconnects), (false, 1));
    let client = session.meta().await.unwrap();
    client.batch_execute("SELECT 1").await.unwrap();
    drop(client);
    session.close().await;
}

#[tokio::test]
async fn a_server_that_stops_and_starts_is_found_again_and_nothing_is_sent_twice() {
    let proxy = Proxy::start().await;
    let Some(session) = through(&proxy).await else {
        return;
    };
    let schema = "angkordb_offline";
    run_script(
        &session,
        "setup",
        &format!(
            "DROP SCHEMA IF EXISTS {schema} CASCADE; CREATE SCHEMA {schema};
             CREATE TABLE {schema}.t (n int); INSERT INTO {schema}.t VALUES (0)"
        ),
    )
    .await
    .unwrap();
    // One tab saved its work, one has a transaction open, one has a failed one.
    let add = format!("UPDATE {schema}.t SET n = n + 1");
    run_script(&session, "saved", &add).await.unwrap();
    run_script(&session, "open", &format!("BEGIN; {add}"))
        .await
        .unwrap();
    let failed = run_script(&session, "failed", "BEGIN; SELECT 1/0")
        .await
        .unwrap();
    assert_eq!(failed.transaction.state, TxState::Failed);

    proxy.set_down(true);
    for _ in 0..3 {
        session.check().await.expect_err("the server is down");
    }
    assert!(session.health().reconnecting);
    assert_eq!(session.take_lost_transactions(), ["failed", "open"]);
    assert!(session.take_lost_transactions().is_empty(), "said once");
    // What is run while it is down fails, and stays failed.
    assert!(run_script(&session, "saved", &add).await.is_err());

    proxy.set_down(false);
    session.check().await.unwrap();
    let health = session.health();
    assert_eq!((health.reconnecting, health.reconnects), (false, 1));
    let client = session.meta().await.unwrap();
    let n: i32 = client
        .query_one(&format!("SELECT n FROM {schema}.t"), &[])
        .await
        .unwrap()
        .get(0);
    assert_eq!(n, 1, "only the saved update, and only once");
    drop(client);
    // The tab goes on, outside any transaction, and has nothing more to say about the old one.
    let after = run_script(&session, "open", "SELECT 1").await.unwrap();
    assert_eq!(after.transaction.state, TxState::Idle);
    assert!(!after.transaction.lost);
    run_script(&session, "setup", &format!("DROP SCHEMA {schema} CASCADE"))
        .await
        .unwrap();
    session.close().await;
}

#[tokio::test]
async fn a_failed_transaction_on_a_good_connection_is_not_taken_for_a_lost_one() {
    let Some(session) = open_or_skip().await else {
        return;
    };
    session.set_idle_check(Duration::ZERO);
    run_script(&session, "tab", "BEGIN; SELECT 1/0")
        .await
        .unwrap();
    session.check().await.unwrap();
    let again = run_script(&session, "tab", "SELECT 1").await.unwrap();
    assert_eq!(again.transaction.state, TxState::Failed);
    assert!(!again.transaction.lost);
    assert_eq!(session.health().reconnects, 0);
    session.close().await;
}

#[test]
fn the_connection_asks_the_network_often_enough_to_notice_it_is_gone() {
    let config = pg_config(&dev_config(), Some("x"));
    assert!(config.get_keepalives());
    assert_eq!(config.get_keepalives_idle(), Duration::from_secs(60));
    assert_eq!(
        config.get_keepalives_interval(),
        Some(Duration::from_secs(10))
    );
    assert_eq!(config.get_keepalives_retries(), Some(3));
    assert_eq!(
        config.get_tcp_user_timeout().copied(),
        Some(Duration::from_secs(30))
    );
}
