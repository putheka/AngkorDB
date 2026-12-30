//! Which cell a refused change is about, and the rule it broke (ANG-192).
//!
//! PostgreSQL names the column for a missing value and the constraint for a broken rule, but for
//! text that is not a number it names neither. Then the values are cast again, one by one.

use std::collections::BTreeMap;

use tokio_postgres::Client;
use tokio_postgres::error::{DbError, SqlState};
use tokio_postgres::types::Type;

use crate::models::changes::{BrokenRule, CellValue, ChangeKind, ChangePlace, TableChanges};
use crate::models::schema::TableDescription;

/// Fill in the columns and the rule of `place`. Asked after the transaction was rolled back.
/// What can't be found out is left empty: the error itself is what matters.
pub async fn explain(
    client: &Client,
    desc: &TableDescription,
    changes: &TableChanges,
    error: &DbError,
    place: &mut ChangePlace,
) {
    if let Some(name) = error.constraint()
        && let Some((definition, columns)) = rule(client, desc, error, name).await
    {
        place.rule = Some(BrokenRule {
            name: name.to_owned(),
            definition,
        });
        place.columns = columns;
    }
    let index = place.index as usize;
    let values = match place.kind {
        ChangeKind::Update => changes.updates.get(index).map(|u| &u.values),
        ChangeKind::Insert => changes.inserts.get(index).map(|i| &i.values),
        ChangeKind::Delete => None,
    };
    let Some(values) = values else {
        // Another table's rule: none of the columns is one of this row's.
        place.columns.clear();
        return;
    };
    if let Some(column) = error.column()
        && error.table() == Some(desc.name.as_str())
    {
        place.columns = vec![column.to_owned()];
    }
    if place.columns.is_empty() {
        place
            .columns
            .extend(misfit(client, desc, values, error).await);
    }
}

/// How a constraint is defined, and its columns when it is one of this table.
async fn rule(
    client: &Client,
    desc: &TableDescription,
    error: &DbError,
    name: &str,
) -> Option<(String, Vec<String>)> {
    // A partition has the constraints of its parent. A unique index need not have a constraint,
    // and a domain has its rules on the type.
    const SQL: &str = "
        WITH mine AS (
            SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $4 AND c.relname = $5),
        said AS (
            SELECT c.oid,
                   c.oid IN (SELECT oid FROM mine)
                   OR EXISTS (SELECT 1 FROM pg_inherits i, mine
                               WHERE i.inhrelid = c.oid AND i.inhparent = mine.oid) AS own
              FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = $1 AND c.relname = $2)
        SELECT definition, columns FROM (
            SELECT 1 AS place, pg_get_constraintdef(k.oid) AS definition,
                   CASE WHEN said.own THEN ARRAY(
                       SELECT a.attname::text FROM pg_attribute a
                        WHERE a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
                        ORDER BY array_position(k.conkey, a.attnum))
                   ELSE '{}' END AS columns
              FROM pg_constraint k JOIN said ON said.oid = k.conrelid
             WHERE k.conname = $3
            UNION ALL
            SELECT 2, pg_get_indexdef(x.indexrelid),
                   CASE WHEN said.own THEN ARRAY(
                       SELECT a.attname::text FROM pg_attribute a
                        WHERE a.attrelid = x.indrelid AND a.attnum = ANY (x.indkey::int2[])
                        ORDER BY a.attnum)
                   ELSE '{}' END
              FROM pg_index x JOIN pg_class i ON i.oid = x.indexrelid JOIN said ON said.oid = x.indrelid
             WHERE i.relname = $3
            UNION ALL
            SELECT 3, pg_get_constraintdef(k.oid), '{}'
              FROM pg_constraint k JOIN pg_type t ON t.oid = k.contypid
              JOIN pg_namespace n ON n.oid = t.typnamespace
             WHERE k.conname = $3 AND n.nspname = $1 AND t.typname = $6) found
        ORDER BY place LIMIT 1";
    let schema = error.schema().unwrap_or_default();
    let table = error.table().unwrap_or_default();
    let datatype = error.datatype().unwrap_or_default();
    let row = client
        .query_typed(
            SQL,
            &[
                (&schema, Type::TEXT),
                (&table, Type::TEXT),
                (&name, Type::TEXT),
                (&desc.schema, Type::TEXT),
                (&desc.name, Type::TEXT),
                (&datatype, Type::TEXT),
            ],
        )
        .await
        .ok()?
        .into_iter()
        .next()?;
    Some((row.try_get(0).ok()?, row.try_get(1).ok()?))
}

/// The one value that does not fit its column.
async fn misfit(
    client: &Client,
    desc: &TableDescription,
    values: &BTreeMap<String, CellValue>,
    error: &DbError,
) -> Option<String> {
    for column in &desc.columns {
        let Some(CellValue::Value { text }) = values.get(&column.name) else {
            continue;
        };
        if *error.code() == SqlState::STRING_DATA_RIGHT_TRUNCATION {
            // A cast written out cuts the text instead of refusing it.
            if limit_of(&column.type_name).is_some_and(|limit| too_long(text, limit)) {
                return Some(column.name.clone());
            }
            continue;
        }
        let cast = format!("SELECT ($1::text::{})::text", column.type_name);
        if let Err(e) = client.query_typed(&cast, &[(text, Type::TEXT)]).await
            && e.code() == Some(error.code())
        {
            return Some(column.name.clone());
        }
    }
    None
}

/// 20 for `character varying(20)` and `character(20)`.
fn limit_of(type_name: &str) -> Option<usize> {
    let inner = type_name
        .strip_prefix("character varying(")
        .or_else(|| type_name.strip_prefix("character("))?;
    inner.strip_suffix(')')?.parse().ok()
}

/// Spaces that don't fit are dropped, not refused.
fn too_long(text: &str, limit: usize) -> bool {
    text.chars().skip(limit).any(|c| c != ' ')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lengths_are_counted_in_characters() {
        assert_eq!(limit_of("character varying(20)"), Some(20));
        assert_eq!(limit_of("character(3)"), Some(3));
        assert_eq!(limit_of("character varying"), None);
        assert_eq!(limit_of("character varying(5)[]"), None);
        assert!(!too_long("ខ្មែរ", 5));
        assert!(!too_long("abc   ", 3));
        assert!(too_long("abcd", 3));
    }
}
