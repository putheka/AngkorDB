//! What the home screen says about a database (ANG-153): its largest tables, its size, and how
//! many connections it has.

use std::time::Duration;

use tokio_postgres::Client;
use tokio_postgres::error::SqlState;
use tokio_postgres::types::ToSql;

use crate::error::AppResult;
use crate::models::schema::{DatabaseHealth, DatabaseTables, ObjectKind, TableSize};

/// PostgreSQL looks at every file of the database to add up its size.
const SIZE_LIMIT: Duration = Duration::from_secs(5);

/// How many tables and views there are outside the system schemas, and the largest ones.
///
/// The sizes come from the catalog, as the last VACUUM or ANALYZE left them. The exact ones
/// (`pg_total_relation_size`) lock each table for a moment, so one that is being altered would
/// keep this waiting. A table that was never analyzed has no size and is left out.
pub async fn tables(client: &Client, limit: u32) -> AppResult<DatabaseTables> {
    const COUNT: &str = "
        SELECT count(*)
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p', 'f', 'v', 'm')
           AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'";
    // The indexes are only looked up for the few that are shown.
    const LARGEST: &str = "
        WITH top AS (
            SELECT c.oid, c.reltoastrelid, n.nspname, c.relname, c.relkind, c.reltuples,
                   c.relpages::int8 + coalesce(t.relpages, 0) AS pages
              FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
              LEFT JOIN pg_class t ON t.oid = c.reltoastrelid
             WHERE c.relkind IN ('r', 'm') AND c.relpages > 0
               AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema'
             ORDER BY pages DESC, c.oid
             LIMIT $1)
        SELECT nspname::text, relname::text,
               CASE relkind WHEN 'm' THEN 'materializedView' ELSE 'table' END,
               CASE WHEN reltuples >= 0 THEN reltuples::float8 END,
               ((pages + coalesce((SELECT sum(i.relpages)
                                     FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid
                                    WHERE x.indrelid IN (top.oid, top.reltoastrelid)), 0))
                 * current_setting('block_size')::int8)::float8 AS bytes
          FROM top
         ORDER BY bytes DESC, nspname, relname";
    let limit = i64::from(limit);
    let shown: [&(dyn ToSql + Sync); 1] = [&limit];
    let (count, largest) =
        tokio::try_join!(client.query_one(COUNT, &[]), client.query(LARGEST, &shown))?;
    Ok(DatabaseTables {
        count: u32::try_from(count.get::<_, i64>(0)).unwrap_or(u32::MAX),
        largest: largest
            .iter()
            .filter_map(|row| {
                Some(TableSize {
                    schema: row.get(0),
                    name: row.get(1),
                    kind: ObjectKind::from_sql(row.get(2))?,
                    row_estimate: row.get(3),
                    bytes: row.get(4),
                })
            })
            .collect(),
    })
}

/// The size of the current database and its open connections. No size when it takes too long.
pub async fn health(client: &mut Client) -> AppResult<DatabaseHealth> {
    let connections: i32 = client
        .query_one(
            "SELECT coalesce(max(numbackends), 0)::int4 FROM pg_stat_database
              WHERE datname = current_database()",
            &[],
        )
        .await?
        .get(0);
    // The limit is the server's own, so nothing goes on running there.
    let transaction = client.build_transaction().read_only(true).start().await?;
    transaction
        .batch_execute(&format!(
            "SET LOCAL statement_timeout = {}",
            SIZE_LIMIT.as_millis()
        ))
        .await?;
    let size = transaction
        .query_one("SELECT pg_database_size(current_database())::float8", &[])
        .await;
    let size_bytes = match size {
        Ok(row) => Some(row.get(0)),
        Err(e) if e.code() == Some(&SqlState::QUERY_CANCELED) => None,
        Err(e) => return Err(e.into()),
    };
    transaction.rollback().await?;
    Ok(DatabaseHealth {
        size_bytes,
        connections: u32::try_from(connections).unwrap_or(0),
    })
}
