//! Read what the ER diagram of a schema draws: its tables with their columns and keys, and the
//! foreign keys that start or end in it (ANG-91). Two queries, whatever the size of the schema.

use tokio_postgres::Client;

use crate::db::classify::{self, Kind};
use crate::db::script;
use crate::error::{AppError, AppErrorPayload, AppResult};
use crate::models::diagram::{
    DiagramApplyFailure, DiagramApplyResult, DiagramColumn, DiagramForeignKey, DiagramTable,
    SchemaDiagram,
};
use crate::models::schema::ObjectKind;

/// How long a statement waits for a lock before the whole list is given up.
pub const LOCK_TIMEOUT_MS: u32 = 10_000;

/// Tables drawn at most. Past a few hundred a diagram is no longer readable anyway.
pub const MAX_DIAGRAM_TABLES: i64 = 500;

/// Run the statements of a diagram change list in one transaction (ANG-112): all of them or
/// none. The statements are what the person saw, so they are run as given, but only if each is
/// one piece of SQL that changes the schema (`CREATE`, `ALTER`, `DROP`, `COMMENT`): this is not
/// a way to run anything else. A statement the server refuses rolls everything back and is
/// named in the result, not as an error: the database is as it was.
pub async fn apply_script(
    client: &Client,
    statements: &[String],
    lock_timeout_ms: u32,
) -> AppResult<DiagramApplyResult> {
    apply_checked(client, statements, lock_timeout_ms, |n, found| {
        if found.kind != Kind::Schema || found.unlocks_writes {
            return Err(AppError::Validation(format!(
                "Statement {n} ({}) doesn't change the schema, so it can't run here.",
                found.command
            )));
        }
        Ok(())
    })
    .await
}

/// Run `statements` in one transaction, all or none, after each has been checked to be one
/// statement and to be what `allowed` accepts (it gets the statement's number, from 1).
pub async fn apply_checked(
    client: &Client,
    statements: &[String],
    lock_timeout_ms: u32,
    allowed: impl Fn(usize, &classify::Classified) -> AppResult<()>,
) -> AppResult<DiagramApplyResult> {
    for (i, sql) in statements.iter().enumerate() {
        let n = i + 1;
        if script::split(sql).len() != 1 {
            return Err(AppError::Validation(format!(
                "Statement {n} is not one statement."
            )));
        }
        allowed(n, &classify::classify(sql))?;
    }
    if statements.is_empty() {
        return Ok(DiagramApplyResult {
            statements: 0,
            failed: None,
        });
    }
    client
        .batch_execute(&format!(
            "BEGIN; SET LOCAL lock_timeout = {lock_timeout_ms}"
        ))
        .await?;
    for (i, sql) in statements.iter().enumerate() {
        if let Err(e) = client.batch_execute(sql).await {
            // An aborted transaction must not go back to the pool.
            let _ = client.batch_execute("ROLLBACK").await;
            return Ok(DiagramApplyResult {
                statements: 0,
                failed: Some(DiagramApplyFailure {
                    index: i as u32,
                    sql: sql.clone(),
                    error: AppErrorPayload::from(&AppError::from(e)),
                }),
            });
        }
    }
    if let Err(e) = client.batch_execute("COMMIT").await {
        let _ = client.batch_execute("ROLLBACK").await;
        return Err(AppError::Change {
            what: "Committing".into(),
            source: Box::new(e.into()),
            place: None,
        });
    }
    Ok(DiagramApplyResult {
        statements: statements.len() as u32,
        failed: None,
    })
}

pub async fn schema_diagram(client: &Client, schema: &str) -> AppResult<SchemaDiagram> {
    let rows = client
        .query(
            "SELECT c.relname::text, c.relkind::text,
                    COALESCE(array_agg(a.attname::text ORDER BY a.attnum)
                               FILTER (WHERE a.attnum IS NOT NULL), '{}'),
                    COALESCE(array_agg(format_type(a.atttypid, a.atttypmod) ORDER BY a.attnum)
                               FILTER (WHERE a.attnum IS NOT NULL), '{}'),
                    COALESCE(array_agg(NOT a.attnotnull ORDER BY a.attnum)
                               FILTER (WHERE a.attnum IS NOT NULL), '{}'),
                    COALESCE(array_agg(COALESCE(a.attnum = ANY (pk.indkey::int2[]), false)
                                       ORDER BY a.attnum)
                               FILTER (WHERE a.attnum IS NOT NULL), '{}'),
                    COALESCE(array_agg(EXISTS (
                                         SELECT 1 FROM pg_index u
                                          WHERE u.indrelid = c.oid
                                            AND u.indisunique AND u.indisvalid AND u.indimmediate
                                            AND u.indnkeyatts = 1 AND u.indkey[0] = a.attnum
                                            AND u.indpred IS NULL AND u.indexprs IS NULL)
                                       ORDER BY a.attnum)
                               FILTER (WHERE a.attnum IS NOT NULL), '{}')
               FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
               LEFT JOIN pg_index pk ON pk.indrelid = c.oid AND pk.indisprimary
               LEFT JOIN pg_attribute a
                      ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
              WHERE n.nspname = $1
                AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
                AND NOT c.relispartition
              GROUP BY c.oid, c.relname, c.relkind, pk.indkey
              ORDER BY c.relname
              LIMIT $2",
            &[&schema, &(MAX_DIAGRAM_TABLES + 1)],
        )
        .await?;

    let truncated = rows.len() as i64 > MAX_DIAGRAM_TABLES;
    let tables = rows
        .iter()
        .take(MAX_DIAGRAM_TABLES as usize)
        .map(|row| {
            let names: Vec<String> = row.get(2);
            let types: Vec<String> = row.get(3);
            let nullable: Vec<bool> = row.get(4);
            let primary: Vec<bool> = row.get(5);
            let unique: Vec<bool> = row.get(6);
            DiagramTable {
                name: row.get(0),
                kind: match row.get::<_, String>(1).as_str() {
                    "p" => ObjectKind::PartitionedTable,
                    "f" => ObjectKind::ForeignTable,
                    "v" => ObjectKind::View,
                    "m" => ObjectKind::MaterializedView,
                    _ => ObjectKind::Table,
                },
                columns: names
                    .into_iter()
                    .zip(types)
                    .zip(nullable.into_iter().zip(primary.into_iter().zip(unique)))
                    .map(
                        |((name, type_name), (nullable, (primary_key, unique)))| DiagramColumn {
                            name,
                            type_name,
                            nullable,
                            primary_key,
                            unique,
                        },
                    )
                    .collect(),
            }
        })
        .collect();

    // `conparentid = 0`: a key on a partitioned table is copied onto each partition, and a key
    // that points at one is copied for each of its partitions; the copies are left out.
    let foreign_keys = client
        .query(
            "SELECT con.conname::text,
                    sn.nspname::text, sc.relname::text,
                    ARRAY(SELECT a.attname::text
                            FROM unnest(con.conkey) WITH ORDINALITY AS k(num, ord)
                            JOIN pg_attribute a
                              ON a.attrelid = con.conrelid AND a.attnum = k.num
                           ORDER BY k.ord),
                    tn.nspname::text, tc.relname::text,
                    ARRAY(SELECT a.attname::text
                            FROM unnest(con.confkey) WITH ORDINALITY AS k(num, ord)
                            JOIN pg_attribute a
                              ON a.attrelid = con.confrelid AND a.attnum = k.num
                           ORDER BY k.ord)
               FROM pg_constraint con
               JOIN pg_class sc ON sc.oid = con.conrelid
               JOIN pg_namespace sn ON sn.oid = sc.relnamespace
               JOIN pg_class tc ON tc.oid = con.confrelid
               JOIN pg_namespace tn ON tn.oid = tc.relnamespace
              WHERE con.contype = 'f'
                AND con.conparentid = 0
                AND (sn.nspname = $1 OR tn.nspname = $1)
              ORDER BY sn.nspname, sc.relname, con.conname",
            &[&schema],
        )
        .await?
        .iter()
        .map(|row| DiagramForeignKey {
            name: row.get(0),
            schema: row.get(1),
            table: row.get(2),
            columns: row.get(3),
            target_schema: row.get(4),
            target_table: row.get(5),
            target_columns: row.get(6),
        })
        .collect();

    Ok(SchemaDiagram {
        schema: schema.to_owned(),
        tables,
        foreign_keys,
        truncated,
    })
}
