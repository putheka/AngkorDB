//! Who is connected and what they are doing (ANG-41).

use serde::{Deserialize, Serialize};

/// One client connection of the server, from `pg_stat_activity`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Backend {
    pub pid: u32,
    pub database: Option<String>,
    pub user: Option<String>,
    pub application: String,
    /// The client's address; `None` for a connection over a Unix socket.
    pub client: Option<String>,
    /// `active`, `idle`, `idle in transaction`, … (`None` when the role may not see it).
    pub state: Option<String>,
    pub wait_event_type: Option<String>,
    pub wait_event: Option<String>,
    /// How long it has been in this state: running the query while `active`, waiting otherwise.
    pub state_secs: Option<f64>,
    /// How long its transaction has been open.
    pub transaction_secs: Option<f64>,
    /// The query it runs, or ran last, cut to a few thousand characters.
    pub query: String,
    /// The pids it waits for.
    pub blocked_by: Vec<u32>,
    /// What it waits for when it is blocked: `ShareLock on public.orders`.
    pub lock_wait: Option<String>,
    /// The connection the app used to ask. It can't be stopped from here.
    pub is_self: bool,
}

/// The process list with the numbers of the whole server, read at the same time (ANG-218).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub backends: Vec<Backend>,
    /// `max_connections`.
    pub max_connections: u32,
    /// Blocks found in the cache, and blocks that had to be read, since the server's statistics
    /// were last reset. Two readings tell the share of the time in between.
    pub blocks_hit: f64,
    pub blocks_read: f64,
}

/// Someone who holds what a query waits for (ANG-206).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Blocker {
    /// 0 for a prepared transaction, which no connection holds.
    pub pid: u32,
    /// The query tab of this app whose connection it is.
    pub tab_id: Option<String>,
    pub user: Option<String>,
    pub application: Option<String>,
    pub state: Option<String>,
    /// How long its transaction has been open.
    pub transaction_secs: Option<f64>,
}

/// Why the query of a tab does not get on: it waits for a lock.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueryWait {
    /// `ShareLock on orders`.
    pub lock: Option<String>,
    pub blockers: Vec<Blocker>,
}

/// What to do to a backend.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Signal {
    /// Stop the query it runs; the connection stays (`pg_cancel_backend`).
    Cancel,
    /// Close the connection, which rolls back its transaction (`pg_terminate_backend`).
    Terminate,
}
