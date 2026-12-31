//! The process list and the locks: `pg_stat_activity` and `pg_blocking_pids` (ANG-41).

use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::models::activity::{Activity, Backend, Blocker, QueryWait, Signal};

/// How much of a query is sent: enough to read, not enough to flood the list.
const QUERY_CHARS: i32 = 4000;

const ACTIVITY_SQL: &str = "
SELECT a.pid,
       a.datname::text,
       a.usename::text,
       a.application_name::text,
       host(a.client_addr),
       a.state::text,
       a.wait_event_type::text,
       a.wait_event::text,
       EXTRACT(EPOCH FROM now() - CASE WHEN a.state = 'active' THEN a.query_start ELSE a.state_change END)::float8,
       EXTRACT(EPOCH FROM now() - a.xact_start)::float8,
       left(coalesce(a.query, ''), $1),
       pg_blocking_pids(a.pid),
       (SELECT l.mode || ' on ' || coalesce(l.relation::regclass::text, l.locktype)
          FROM pg_locks l WHERE l.pid = a.pid AND NOT l.granted LIMIT 1),
       a.pid = pg_backend_pid()
  FROM pg_stat_activity a
 WHERE a.backend_type = 'client backend'
 ORDER BY a.pid";

fn pid(value: i32) -> u32 {
    u32::try_from(value).unwrap_or(0)
}

/// Every client connection of the server, with who blocks it. A role that is not a superuser
/// sees the details of its own connections only; the rest come back with empty fields.
pub async fn list(client: &Client) -> AppResult<Vec<Backend>> {
    let rows = client.query(ACTIVITY_SQL, &[&QUERY_CHARS]).await?;
    Ok(rows
        .iter()
        .map(|row| Backend {
            pid: pid(row.get(0)),
            database: row.get(1),
            user: row.get(2),
            application: row.get(3),
            client: row.get(4),
            state: row.get(5),
            wait_event_type: row.get(6),
            wait_event: row.get(7),
            state_secs: row.get(8),
            transaction_secs: row.get(9),
            query: row.get(10),
            blocked_by: row.get::<_, Vec<i32>>(11).into_iter().map(pid).collect(),
            lock_wait: row.get(12),
            is_self: row.get(13),
        })
        .collect())
}

const WAIT_SQL: &str = "
SELECT b.pid,
       a.usename::text,
       a.application_name::text,
       a.state::text,
       EXTRACT(EPOCH FROM now() - a.xact_start)::float8,
       (SELECT l.mode || ' on ' || coalesce(l.relation::regclass::text, l.locktype)
          FROM pg_locks l WHERE l.pid = $1 AND NOT l.granted LIMIT 1)
  FROM (SELECT DISTINCT unnest(pg_blocking_pids($1)) AS pid) b
  LEFT JOIN pg_stat_activity a ON a.pid = b.pid
 ORDER BY b.pid";

/// Who holds the lock that a backend waits for; `None` when it waits for none.
pub async fn waits_for(client: &Client, backend: u32) -> AppResult<Option<QueryWait>> {
    let target = i32::try_from(backend)
        .map_err(|_| AppError::Validation(format!("{backend} is not a process id.")))?;
    let rows = client.query(WAIT_SQL, &[&target]).await?;
    let Some(first) = rows.first() else {
        return Ok(None);
    };
    Ok(Some(QueryWait {
        lock: first.get(5),
        blockers: rows
            .iter()
            .map(|row| Blocker {
                pid: pid(row.get(0)),
                tab_id: None,
                user: row.get(1),
                application: row.get(2),
                state: row.get(3),
                transaction_secs: row.get(4),
            })
            .collect(),
    }))
}

const SERVER_SQL: &str = "
SELECT current_setting('max_connections')::int,
       coalesce(sum(blks_hit), 0)::float8,
       coalesce(sum(blks_read), 0)::float8
  FROM pg_stat_database";

/// [`list`], with how full the server is and how much it finds in its cache.
pub async fn read(client: &Client) -> AppResult<Activity> {
    let (backends, server) = tokio::try_join!(list(client), async {
        Ok(client.query_one(SERVER_SQL, &[]).await?)
    })?;
    Ok(Activity {
        backends,
        max_connections: u32::try_from(server.get::<_, i32>(0)).unwrap_or(0),
        blocks_hit: server.get(1),
        blocks_read: server.get(2),
    })
}

/// Cancel the query of a backend, or close its connection. `false`: there was no such backend
/// any more (it finished first). A role that may not do this gets PostgreSQL's own error.
pub async fn signal(client: &Client, backend: u32, signal: Signal) -> AppResult<bool> {
    let target = i32::try_from(backend)
        .map_err(|_| AppError::Validation(format!("{backend} is not a process id.")))?;
    let own: i32 = client
        .query_one("SELECT pg_backend_pid()", &[])
        .await?
        .get(0);
    if own == target {
        return Err(AppError::Validation(
            "That is the connection this list is read with.".into(),
        ));
    }
    let sql = match signal {
        Signal::Cancel => "SELECT pg_cancel_backend($1)",
        Signal::Terminate => "SELECT pg_terminate_backend($1)",
    };
    Ok(client.query_one(sql, &[&target]).await?.get(0))
}
