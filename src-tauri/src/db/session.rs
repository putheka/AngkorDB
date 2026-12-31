use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};

use deadpool_postgres::{
    Hook, HookError, Manager, ManagerConfig, Object, Pool, PoolError, RecyclingMethod, Runtime,
    TimeoutType,
};
use tokio::sync::Mutex;
use tokio_postgres::{AsyncMessage, Client, Config};
use tokio_postgres_rustls::MakeRustlsConnect;

use crate::db::attempt::{Attempt, ConnectStage};
use crate::db::probe::probe;
use crate::db::ssh::{SshSetup, SshTunnel};
use crate::db::tls::TlsOptions;
use crate::db::{config, query, tls};
use crate::error::{AppError, AppResult};
use crate::models::connection::{ConnectionConfig, ConnectionInfo, SafeMode};
use crate::models::query::{MAX_NOTICES, Notice, TxState};

/// Pooled connections for introspection, grid fetches and `apply_changes` (ANG-8 D3).
const META_POOL_SIZE: usize = 3;
const POOL_WAIT_TIMEOUT: Duration = Duration::from_secs(10);

/// A connection idle for this long is checked before it is used again: after the laptop slept or
/// the Wi-Fi changed it can look open and be dead.
const IDLE_CHECK: Duration = Duration::from_secs(20);
/// How long a check may take before the connection counts as lost.
const PING_TIMEOUT: Duration = Duration::from_secs(2);

/// Is the connection answering? Asked with an empty query: the server takes that also inside a
/// failed transaction, where it refuses everything else.
async fn alive(client: &Client) -> bool {
    matches!(
        tokio::time::timeout(PING_TIMEOUT, client.simple_query("")).await,
        Ok(Ok(_))
    )
}

/// What the connection has been through, for the status bar.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SessionHealth {
    /// A lost connection was found and a new one is not there yet.
    pub reconnecting: bool,
    /// How many times a lost connection was replaced.
    pub reconnects: u32,
}

#[derive(Default)]
struct Health {
    reconnecting: AtomicBool,
    reconnects: AtomicU32,
    /// 0 checks every connection each time it is used (tests).
    idle_check_ms: AtomicU64,
}

impl Health {
    fn lost(&self) {
        self.reconnecting.store(true, Ordering::SeqCst);
    }

    /// A new connection is working again.
    fn recovered(&self) {
        if self.reconnecting.swap(false, Ordering::SeqCst) {
            self.reconnects.fetch_add(1, Ordering::SeqCst);
        }
    }

    fn idle_check(&self) -> Duration {
        Duration::from_millis(self.idle_check_ms.load(Ordering::SeqCst))
    }
}

/// One open database connection (ANG-8 D3).
///
/// - `meta_pool`: shared, short-lived work.
/// - `tabs`: one dedicated, non-pooled client per query tab, so session state
///   (`SET`, temp tables, `BEGIN` … `COMMIT` across runs) survives between runs.
pub struct Session {
    /// Shared with the pool, whose new connections are set up by it. Only its safe mode changes.
    config: Arc<RwLock<Arc<ConnectionConfig>>>,
    /// When the safe mode last changed: pooled connections from before are not used again.
    changed: Arc<std::sync::Mutex<Option<Instant>>>,
    /// Whether each tab's server connection was told to refuse writes.
    guarded: std::sync::Mutex<HashMap<String, bool>>,
    info: ConnectionInfo,
    pg_config: Config,
    tls: MakeRustlsConnect,
    meta_pool: Pool,
    tabs: Mutex<HashMap<String, (Arc<Client>, Instant)>>,
    /// The server process of each tab's connection, to find who it waits for while it is busy.
    pids: std::sync::Mutex<HashMap<String, u32>>,
    health: Arc<Health>,
    /// What each tab's server connection has said (`RAISE NOTICE`, …) since it was last read.
    notices: std::sync::Mutex<HashMap<String, Arc<std::sync::Mutex<Vec<Notice>>>>>,
    /// What each tab's transaction was the last time it was looked at.
    transactions: std::sync::Mutex<HashMap<String, TxState>>,
    /// Tabs whose connection was replaced while a transaction was open, not yet reported.
    lost_transactions: std::sync::Mutex<HashSet<String>>,
    /// Whose turn it is on each tab's connection: a run and an estimate must not mix their
    /// statements, one is in a transaction of its own.
    turns: std::sync::Mutex<HashMap<String, Arc<Mutex<()>>>>,
    /// The SSH tunnel the connections go through, if the connection has one. Shared with the
    /// sessions made by `switch_database`; the tunnel closes when the last of them goes.
    tunnel: std::sync::Mutex<Option<Arc<SshTunnel>>>,
}

impl Session {
    /// Connect and read the server version. Fails fast on bad host, credentials or TLS.
    pub async fn open(config: ConnectionConfig, password: Option<&str>) -> AppResult<Self> {
        Self::open_with_ssh(config, password, None).await
    }

    /// Like [`Session::open`], through the SSH tunnel the connection asks for (`ssh`: its
    /// password or passphrase and where host keys are kept; `None` uses the defaults).
    pub async fn open_with_ssh(
        config: ConnectionConfig,
        password: Option<&str>,
        ssh: Option<SshSetup>,
    ) -> AppResult<Self> {
        Self::open_with(
            config,
            password,
            Extras {
                ssh,
                ..Extras::default()
            },
        )
        .await
    }

    /// [`Session::open`] with everything a connection can need besides its password.
    pub async fn open_with(
        config: ConnectionConfig,
        password: Option<&str>,
        extras: Extras,
    ) -> AppResult<Self> {
        let tls = tls::make_tls(&TlsOptions::of(&config, extras.ssl_key_passphrase))?;
        let reach = |stage| {
            if let Some(attempt) = &extras.attempt {
                attempt.reach(stage);
            }
        };
        if config.ssh.is_some() {
            reach(ConnectStage::Ssh);
        }
        let tunnel = open_tunnel(&config, extras.ssh).await?;
        reach(ConnectStage::Database);
        let pg_config =
            config::pg_config_via(&config, password, tunnel.as_ref().map(|t| t.local_port()));
        Self::connect(config, pg_config, tls, tunnel).await
    }

    /// Open another database on the same server with the same credentials: a new session
    /// with its own pool (ANG-8 D3). This session stays open and usable if that fails.
    pub async fn switch_database(&self, database: &str) -> AppResult<Self> {
        let mut config = ConnectionConfig::clone(&self.config());
        config.database = database.to_owned();
        let mut pg_config = self.pg_config.clone();
        pg_config.dbname(database);
        let tunnel = self
            .tunnel
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        Self::connect(config, pg_config, self.tls.clone(), tunnel).await
    }

    async fn connect(
        config: ConnectionConfig,
        pg_config: Config,
        tls: MakeRustlsConnect,
        tunnel: Option<Arc<SshTunnel>>,
    ) -> AppResult<Self> {
        let started = Instant::now();
        let health = Arc::new(Health {
            idle_check_ms: AtomicU64::new(
                u64::try_from(IDLE_CHECK.as_millis()).unwrap_or(u64::MAX),
            ),
            ..Health::default()
        });

        let manager = Manager::from_config(
            pg_config.clone(),
            tls.clone(),
            ManagerConfig {
                recycling_method: RecyclingMethod::Fast,
            },
        );
        let mut pool = Pool::builder(manager)
            .max_size(META_POOL_SIZE)
            .runtime(Runtime::Tokio1)
            .wait_timeout(Some(POOL_WAIT_TIMEOUT))
            .create_timeout(Some(config::CONNECT_TIMEOUT));
        // A new connection: set it up, and if it replaces a lost one, say it is back.
        let config = Arc::new(RwLock::new(Arc::new(config)));
        let settings = Arc::clone(&config);
        let recovered = Arc::clone(&health);
        pool = pool.post_create(Hook::async_fn(move |client, _| {
            let (sql, health) = (
                config::init_sql(&current(&settings)),
                Arc::clone(&recovered),
            );
            Box::pin(async move {
                if let Some(sql) = sql {
                    client
                        .batch_execute(&sql)
                        .await
                        .map_err(HookError::Backend)?;
                }
                health.recovered();
                Ok(())
            })
        }));
        // A connection that has been idle a while is asked if it is still there before it is used;
        // if not it is dropped and the pool makes a new one.
        let watching = Arc::clone(&health);
        let changed = Arc::new(std::sync::Mutex::new(None::<Instant>));
        let last_change = Arc::clone(&changed);
        pool = pool.pre_recycle(Hook::async_fn(move |client, metrics| {
            let health = Arc::clone(&watching);
            let idle = metrics.last_used();
            let outdated = last_change
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .is_some_and(|at| metrics.created <= at);
            Box::pin(async move {
                if outdated {
                    return Err(HookError::message("the safe mode changed"));
                }
                let fresh = idle < health.idle_check() && !client.is_closed();
                if fresh || alive(client).await {
                    return Ok(());
                }
                health.lost();
                Err(HookError::message("the connection was lost"))
            })
        }));
        let meta_pool = pool.build().map_err(|e| AppError::Pool(e.to_string()))?;

        let server_version = server_version(&*meta_pool.get().await?).await?;
        let info = ConnectionInfo {
            server_version,
            latency_ms: elapsed_ms(started),
        };

        Ok(Self {
            config,
            changed,
            guarded: std::sync::Mutex::new(HashMap::new()),
            info,
            pg_config,
            tls,
            meta_pool,
            health,
            tabs: Mutex::new(HashMap::new()),
            pids: std::sync::Mutex::new(HashMap::new()),
            notices: std::sync::Mutex::new(HashMap::new()),
            transactions: std::sync::Mutex::new(HashMap::new()),
            lost_transactions: std::sync::Mutex::new(HashSet::new()),
            turns: std::sync::Mutex::new(HashMap::new()),
            tunnel: std::sync::Mutex::new(tunnel),
        })
    }

    /// The local port of the SSH tunnel, when the connection goes through one.
    pub fn tunnel_port(&self) -> Option<u16> {
        self.tunnel
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|t| t.local_port())
    }

    /// The connection's settings, with the safe mode as it is now.
    pub fn config(&self) -> Arc<ConnectionConfig> {
        current(&self.config)
    }

    /// Follow a safe mode that was changed while the connection is open. Pooled connections are
    /// replaced; a tab's own one is told before its next statement (see [`Self::guard_tab`]).
    /// What is running at this moment finishes under the old one.
    pub fn set_safe_mode(&self, mode: SafeMode) {
        {
            let mut config = self.config.write().unwrap_or_else(|e| e.into_inner());
            if config.safe_mode == mode {
                return;
            }
            Arc::make_mut(&mut config).safe_mode = mode;
        }
        // After the settings: a connection made in between is replaced once too often, never kept.
        *self.changed.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    }

    /// Make a tab's server connection refuse writes, or allow them again, as the safe mode says
    /// now. Call it before every statement: it asks the server nothing unless there is a change.
    ///
    /// The setting only counts from the next transaction on, and a rollback takes it back. So an
    /// open transaction is made read-only itself, each time, until it is over. What it wrote
    /// before that was allowed, and can still be committed.
    pub async fn guard_tab(&self, tab_id: &str, client: &Client) -> AppResult<()> {
        let wanted = self.config().safe_mode == SafeMode::ReadOnly;
        let is = self
            .guarded
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(tab_id)
            .copied();
        if is == Some(wanted) {
            return Ok(());
        }
        match query::transaction_state(client).await {
            // The server refuses everything but the end of it.
            Some(TxState::Failed) => return Ok(()),
            Some(TxState::Open) => {
                if wanted {
                    client.batch_execute("SET TRANSACTION READ ONLY").await?;
                }
                return Ok(());
            }
            Some(TxState::Idle) | None => {}
        }
        client
            .batch_execute(if wanted {
                "SET default_transaction_read_only = on"
            } else {
                "RESET default_transaction_read_only"
            })
            .await?;
        self.guarded
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(tab_id.to_owned(), wanted);
        Ok(())
    }

    pub fn info(&self) -> &ConnectionInfo {
        &self.info
    }

    /// Whether the connection was lost and found again, for the status bar.
    pub fn health(&self) -> SessionHealth {
        SessionHealth {
            reconnecting: self.health.reconnecting.load(Ordering::SeqCst),
            reconnects: self.health.reconnects.load(Ordering::SeqCst),
        }
    }

    /// Check a connection that has been idle this long before using it again. Zero: every time.
    #[doc(hidden)]
    pub fn set_idle_check(&self, after: Duration) {
        self.health.idle_check_ms.store(
            u64::try_from(after.as_millis()).unwrap_or(u64::MAX),
            Ordering::SeqCst,
        );
    }

    /// A pooled client for short metadata / grid work. Returned to the pool on drop.
    pub async fn meta(&self) -> AppResult<Object> {
        Ok(self.meta_pool.get().await?)
    }

    /// Is the server there? Always asks it, unlike [`Self::meta`], whose idle limit a regular
    /// check would keep from ever being reached. A dead connection is replaced; an error means
    /// there is no new one either. Runs nothing of the person's: only an empty query is sent.
    pub async fn check(&self) -> AppResult<()> {
        // One more than the pool holds: every one of them may be dead.
        for _ in 0..=META_POOL_SIZE {
            let status = self.meta_pool.status();
            if status.size >= status.max_size && status.available == 0 {
                // All of them are at work: they say it themselves when the server goes.
                return Ok(());
            }
            let was_lost = self.health.reconnecting.load(Ordering::SeqCst);
            let client = match self.meta_pool.get().await {
                Ok(client) => client,
                Err(PoolError::Timeout(TimeoutType::Wait)) => return Ok(()),
                Err(e) => {
                    self.health.lost();
                    self.drop_dead_tabs(true).await;
                    return Err(e.into());
                }
            };
            if alive(&client).await {
                self.drop_dead_tabs(was_lost).await;
                return Ok(());
            }
            self.health.lost();
            // This one is gone, and what waits beside it is as old.
            drop(Object::take(client));
            self.meta_pool.retain(|_, _| false);
        }
        Err(AppError::Timeout("the server does not answer".into()))
    }

    /// Let go of tab connections that are dead, and remember the transactions that went with
    /// them. A closed one is known to be; `ask` the others only when something is wrong, since
    /// asking keeps the server from ending an idle transaction by its own rules.
    async fn drop_dead_tabs(&self, ask: bool) {
        // One that something still runs on is not asked: the answer would wait behind that.
        let idle: Vec<(String, Arc<Client>)> = self
            .tabs
            .lock()
            .await
            .iter()
            .filter(|(_, (client, _))| {
                client.is_closed() || (ask && Arc::strong_count(client) == 1)
            })
            .map(|(id, (client, _))| (id.clone(), Arc::clone(client)))
            .collect();
        let mut asked = tokio::task::JoinSet::new();
        for (id, client) in idle {
            asked.spawn(async move {
                let dead = client.is_closed() || !alive(&client).await;
                (id, client, dead)
            });
        }
        while let Some(Ok((id, client, dead))) = asked.join_next().await {
            let mut tabs = self.tabs.lock().await;
            // Unless a run has replaced it meanwhile.
            let same = tabs
                .get(&id)
                .is_some_and(|(now, _)| Arc::ptr_eq(now, &client));
            if dead && same {
                tabs.remove(&id);
                self.transaction_lost(&id);
            }
        }
    }

    /// The dedicated client for a query tab, connected on first use and
    /// reconnected if the server closed it.
    pub async fn tab_client(&self, tab_id: &str) -> AppResult<Arc<Client>> {
        let known = self
            .tabs
            .lock()
            .await
            .get(tab_id)
            .map(|(client, used)| (Arc::clone(client), used.elapsed()));
        let had_connection = known.is_some();
        if let Some((client, idle)) = known
            && !client.is_closed()
        {
            if idle < self.health.idle_check() || alive(&client).await {
                if let Some(entry) = self.tabs.lock().await.get_mut(tab_id) {
                    entry.1 = Instant::now();
                }
                self.guard_tab(tab_id, &client).await?;
                return Ok(client);
            }
            // Open, and not answering: the laptop slept, or the network changed. A new
            // connection is made below (what the old one had set up is gone with it).
            self.health.lost();
        }

        // A connection that was there is being replaced: whatever transaction it had open went
        // with it, and the person should hear about it.
        if had_connection {
            self.transaction_lost(tab_id);
        }

        // Connect without holding the lock so other tabs aren't blocked.
        let (client, mut connection) = self.pg_config.connect(self.tls.clone()).await?;
        // The connection is polled by hand so that notices can be kept: they come on the same
        // socket as the results, ahead of the statement's own completion.
        let heard = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink = Arc::clone(&heard);
        tokio::spawn(async move {
            // Ends when the client is dropped or the server closes the socket.
            while let Some(Ok(message)) =
                std::future::poll_fn(|cx| connection.poll_message(cx)).await
            {
                if let AsyncMessage::Notice(notice) = message
                    && let Ok(mut list) = sink.lock()
                {
                    match list.len().cmp(&MAX_NOTICES) {
                        std::cmp::Ordering::Less => list.push(Notice::from(&notice)),
                        std::cmp::Ordering::Equal => list.push(Notice::overflow()),
                        std::cmp::Ordering::Greater => {}
                    }
                }
            }
        });
        let config = self.config();
        if let Some(sql) = config::init_sql(&config) {
            client.batch_execute(&sql).await?;
        }
        let pid = backend_pid(&client).await;
        {
            let mut pids = self.pids.lock().unwrap_or_else(|e| e.into_inner());
            match pid {
                Some(pid) => pids.insert(tab_id.to_owned(), pid),
                None => pids.remove(tab_id),
            };
        }
        self.guarded
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(tab_id.to_owned(), config.safe_mode == SafeMode::ReadOnly);

        let client = Arc::new(client);
        if let Ok(mut notices) = self.notices.lock() {
            notices.insert(tab_id.to_owned(), heard);
        }
        self.tabs
            .lock()
            .await
            .insert(tab_id.to_owned(), (Arc::clone(&client), Instant::now()));
        self.health.recovered();
        Ok(client)
    }

    /// The lock to hold while statements that belong together run on the tab's connection.
    pub fn tab_turn(&self, tab_id: &str) -> Arc<Mutex<()>> {
        Arc::clone(
            self.turns
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .entry(tab_id.to_owned())
                .or_default(),
        )
    }

    /// What the tab's connection has said since this was last called, oldest first.
    pub fn take_notices(&self, tab_id: &str) -> Vec<Notice> {
        let heard = self
            .notices
            .lock()
            .ok()
            .and_then(|notices| notices.get(tab_id).cloned());
        heard
            .and_then(|list| list.lock().ok().map(|mut list| std::mem::take(&mut *list)))
            .unwrap_or_default()
    }

    /// Remember what the tab's transaction is now.
    pub fn set_transaction(&self, tab_id: &str, state: TxState) {
        let mut known = self.transactions.lock().unwrap_or_else(|e| e.into_inner());
        if state == TxState::Idle {
            known.remove(tab_id);
        } else {
            known.insert(tab_id.to_owned(), state);
        }
    }

    /// The tab's connection was replaced: if it was in a transaction, remember to say so.
    pub(crate) fn transaction_lost(&self, tab_id: &str) {
        let was_open = self
            .transactions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id)
            .is_some();
        if was_open {
            self.lost_transactions
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(tab_id.to_owned());
        }
    }

    /// Was a transaction of this tab lost since the last call? Reads it once: the next call
    /// says `false` again.
    pub fn take_transaction_lost(&self, tab_id: &str) -> bool {
        self.lost_transactions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id)
    }

    /// Every tab whose transaction was lost and that has not been told yet. Reads them once.
    pub fn take_lost_transactions(&self) -> Vec<String> {
        let mut lost: Vec<String> = self
            .lost_transactions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .collect();
        lost.sort();
        lost
    }

    /// Close a tab's dedicated connection (dropped once no query still holds it).
    pub async fn close_tab(&self, tab_id: &str) {
        if let Ok(mut notices) = self.notices.lock() {
            notices.remove(tab_id);
        }
        self.transactions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id);
        self.lost_transactions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id);
        self.turns
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id);
        self.guarded
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id);
        self.pids
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tab_id);
        self.tabs.lock().await.remove(tab_id);
    }

    /// The server process of the tab's connection, once it has one.
    pub fn tab_pid(&self, tab_id: &str) -> Option<u32> {
        let pids = self.pids.lock().unwrap_or_else(|e| e.into_inner());
        pids.get(tab_id).copied()
    }

    /// The query tab whose connection is this server process.
    pub fn tab_of_pid(&self, pid: u32) -> Option<String> {
        let pids = self.pids.lock().unwrap_or_else(|e| e.into_inner());
        pids.iter()
            .find(|(_, known)| **known == pid)
            .map(|(tab, _)| tab.clone())
    }

    /// Ask the server to cancel whatever the tab is running. Returns `false` if the tab has
    /// no open connection. The running query then fails with SQLSTATE `57014`.
    pub async fn cancel_tab(&self, tab_id: &str) -> AppResult<bool> {
        let Some(client) = self
            .tabs
            .lock()
            .await
            .get(tab_id)
            .map(|(client, _)| Arc::clone(client))
        else {
            return Ok(false);
        };
        client.cancel_token().cancel_query(self.tls.clone()).await?;
        Ok(true)
    }

    /// Close every connection of this session.
    pub async fn close(&self) {
        if let Ok(mut notices) = self.notices.lock() {
            notices.clear();
        }
        self.pids.lock().unwrap_or_else(|e| e.into_inner()).clear();
        self.tabs.lock().await.clear();
        self.meta_pool.close();
        // Let go of the tunnel: it closes with the last session that uses it.
        self.tunnel.lock().unwrap_or_else(|e| e.into_inner()).take();
    }
}

/// Which server process answers. Only used to say who waits for whom, so failing is no error.
async fn backend_pid(client: &Client) -> Option<u32> {
    let row = client
        .query_one("SELECT pg_backend_pid()", &[])
        .await
        .ok()?;
    u32::try_from(row.get::<_, i32>(0)).ok()
}

fn current(config: &RwLock<Arc<ConnectionConfig>>) -> Arc<ConnectionConfig> {
    Arc::clone(&config.read().unwrap_or_else(|e| e.into_inner()))
}

/// What a connection needs besides its settings and password: the SSH secret, and the passphrase
/// of its TLS client key.
#[derive(Default)]
pub struct Extras {
    pub ssh: Option<SshSetup>,
    pub ssl_key_passphrase: Option<String>,
    /// Told how far it is while the connection is opened.
    pub attempt: Option<Arc<Attempt>>,
}

/// Open the SSH tunnel of a connection that has one.
pub(crate) async fn open_tunnel(
    config: &ConnectionConfig,
    setup: Option<SshSetup>,
) -> AppResult<Option<Arc<SshTunnel>>> {
    let Some(ssh) = &config.ssh else {
        return Ok(None);
    };
    let setup = setup.unwrap_or_else(|| SshSetup::new(None));
    let tunnel = SshTunnel::open(ssh, &setup, &config.host, config.port).await?;
    Ok(Some(Arc::new(tunnel)))
}

pub(crate) async fn server_version(client: &Client) -> AppResult<String> {
    let row = client
        .query_one("SELECT current_setting('server_version')", &[])
        .await?;
    Ok(row.get(0))
}

pub(crate) fn elapsed_ms(since: Instant) -> u32 {
    u32::try_from(since.elapsed().as_millis()).unwrap_or(u32::MAX)
}

/// Connect once with the given (possibly unsaved) settings and report the server version.
/// Uses no pool and keeps nothing open afterwards.
pub async fn test_connection(
    config: &ConnectionConfig,
    password: Option<&str>,
) -> AppResult<ConnectionInfo> {
    test_connection_with_ssh(config, password, None).await
}

/// [`test_connection`] through the SSH tunnel the settings ask for. The tunnel is closed again
/// afterwards; logging in to the SSH server has its own time limit.
pub async fn test_connection_with_ssh(
    config: &ConnectionConfig,
    password: Option<&str>,
    ssh: Option<SshSetup>,
) -> AppResult<ConnectionInfo> {
    test_connection_with(
        config,
        password,
        Extras {
            ssh,
            ..Extras::default()
        },
    )
    .await
}

/// [`test_connection`] with everything a connection can need besides its password.
pub async fn test_connection_with(
    config: &ConnectionConfig,
    password: Option<&str>,
    extras: Extras,
) -> AppResult<ConnectionInfo> {
    probe(config, password, extras)
        .await
        .outcome
        .map_err(|stop| stop.error)
}
