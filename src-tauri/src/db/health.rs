//! How one table is doing, from the statistics Postgres keeps anyway: how often its indexes were
//! used, dead rows, the last vacuum and ANALYZE (ANG-212). The table itself is never read.

use tokio_postgres::Client;

use crate::error::{AppError, AppResult};
use crate::models::structure::{IndexUse, TableHealth};

pub async fn table_health(client: &Client, schema: &str, table: &str) -> AppResult<TableHealth> {
    // `pg_stats` shows a column's statistics only to those who may read the column. Without that
    // right, or after the counters were lost in a crash, "never analyzed" can't be known.
    let row = client
        .query_opt(
            "SELECT c.oid,
                    COALESCE(s.n_live_tup, 0)::float8, COALESCE(s.n_dead_tup, 0)::float8,
                    COALESCE(s.n_mod_since_analyze, 0)::float8,
                    (EXTRACT(EPOCH FROM GREATEST(s.last_vacuum, s.last_autovacuum)) * 1000)::float8,
                    (EXTRACT(EPOCH FROM GREATEST(s.last_analyze, s.last_autoanalyze)) * 1000)::float8,
                    CASE WHEN has_table_privilege(c.oid, 'SELECT')
                         THEN EXISTS (SELECT 1 FROM pg_stats p
                                       WHERE p.schemaname = n.nspname AND p.tablename = c.relname)
                    END,
                    (COALESCE(s.seq_scan, 0) + COALESCE(s.idx_scan, 0))::float8,
                    (SELECT EXTRACT(EPOCH FROM d.stats_reset) * 1000 FROM pg_stat_database d
                      WHERE d.datname = current_database())::float8,
                    pg_has_role(c.relowner, 'USAGE')
                      OR (SELECT pg_has_role(d.datdba, 'USAGE') FROM pg_database d
                           WHERE d.datname = current_database())
                      OR CASE WHEN current_setting('server_version_num')::int >= 170000
                              THEN has_table_privilege(c.oid, 'MAINTAIN') ELSE false END
               FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
               LEFT JOIN pg_stat_all_tables s ON s.relid = c.oid
              WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('r', 'm', 'p', 'f')",
            &[&schema, &table],
        )
        .await?
        .ok_or_else(|| AppError::NotFound(format!("table {schema}.{table}")))?;
    let oid: u32 = row.get(0);
    let analyzed_at: Option<f64> = row.get(5);
    let has_statistics: Option<bool> = row.get(6);

    let indexes = client
        .query(
            "SELECT i.relname::text, COALESCE(s.idx_scan, 0)::float8,
                    x.indisunique OR x.indisprimary OR x.indisexclusion OR x.indisreplident
                      OR x.indisclustered OR i.relispartition
                      OR EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid = x.indexrelid)
               FROM pg_index x
               JOIN pg_class i ON i.oid = x.indexrelid
               LEFT JOIN pg_stat_all_indexes s ON s.indexrelid = x.indexrelid
              WHERE x.indrelid = $1
              ORDER BY i.relname",
            &[&oid],
        )
        .await?
        .iter()
        .map(|r| IndexUse {
            name: r.get(0),
            scans: r.get(1),
            needed: r.get(2),
        })
        .collect();

    Ok(TableHealth {
        live_rows: row.get(1),
        dead_rows: row.get(2),
        changed_since_analyze: row.get(3),
        vacuumed_at: row.get(4),
        analyzed_at,
        never_analyzed: analyzed_at.is_none() && has_statistics == Some(false),
        reads: row.get(7),
        counting_since: row.get(8),
        can_analyze: row.get::<_, Option<bool>>(9).unwrap_or(false),
        indexes,
    })
}
