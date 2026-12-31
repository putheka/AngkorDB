//! What would happen to the values of a file if it were imported now (ANG-221): which can't be
//! read as their column's type, which are missing, and how the first rows will look. The server
//! is asked, because only it knows its types; nothing is written.

use std::collections::BTreeSet;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64};

use tokio_postgres::Client;
use tokio_postgres::types::Type;

use crate::db::import::{Plan, Row, plan, read_file, unit_of};
use crate::error::{AppError, AppResult};
use crate::models::import::{
    CheckRequest, ImportCheck, ImportProblem, ImportProblemKind, ImportSample,
};

/// Rows that are looked at: enough to find what is wrong, soon enough to wait for.
pub const CHECK_ROWS: usize = 100_000;
const BATCH: usize = 10_000;
/// Rows shown as they will look.
const SHOWN: usize = 20;
const SAMPLES: usize = 5;
/// A server before 16 is asked again for each bad value: this many are looked for.
const MOST_ASKED: usize = 200;

/// `pg_input_is_valid` came with PostgreSQL 16.
const HAS_VALIDATION: &str = "SELECT to_regproc('pg_catalog.pg_input_is_valid') IS NOT NULL";

/// The limit of `character varying(20)` or `character(3)`. A cast cuts what is longer, and
/// writing it is an error, so this is not asked of the server.
fn length_limit(type_name: &str) -> Option<usize> {
    let rest = type_name
        .strip_prefix("character varying(")
        .or_else(|| type_name.strip_prefix("character("))
        .or_else(|| type_name.strip_prefix("varchar("))
        .or_else(|| type_name.strip_prefix("char("))?;
    rest.strip_suffix(')')?.trim().parse().ok()
}

/// What a `serial` column holds; there is no such type to cast to.
fn stored_as(type_name: &str) -> &str {
    match type_name.to_ascii_lowercase().as_str() {
        "serial" | "serial4" => "integer",
        "bigserial" | "serial8" => "bigint",
        "smallserial" | "serial2" => "smallint",
        _ => type_name,
    }
}

const TAKES_ANYTHING: [&str; 3] = ["text", "character varying", "varchar"];

/// Which of `values` can't be read as `type_name`, by their place. The second is `false` when
/// it stopped looking.
async fn bad_values(
    client: &Client,
    validates: bool,
    type_name: &str,
    values: &[Option<&str>],
) -> AppResult<(BTreeSet<usize>, bool)> {
    let mut bad: BTreeSet<usize> = (0..values.len())
        .filter(|i| {
            values[*i].is_some_and(|v| {
                v.contains('\0')
                    || length_limit(type_name)
                        .is_some_and(|n| v.trim_end_matches(' ').chars().count() > n)
            })
        })
        .collect();
    if TAKES_ANYTHING.contains(&type_name) || length_limit(type_name).is_some() {
        return Ok((bad, true));
    }
    let asked: Vec<Option<&str>> = values
        .iter()
        .enumerate()
        .map(|(i, v)| v.filter(|_| !bad.contains(&i)))
        .collect();
    if validates {
        let sql = "SELECT (o - 1)::int8 FROM unnest($1::text[]) WITH ORDINALITY AS t(v, o) \
                   WHERE v IS NOT NULL AND NOT pg_input_is_valid(v, $2::text)";
        let found = client
            .query_typed(sql, &[(&asked, Type::TEXT_ARRAY), (&type_name, Type::TEXT)])
            .await;
        // A type of an extension may still raise an error of its own: then one by one.
        if let Ok(rows) = found {
            bad.extend(
                rows.iter()
                    .filter_map(|r| usize::try_from(r.get::<_, i64>(0)).ok()),
            );
            return Ok((bad, true));
        }
    }
    let complete = by_halves(client, type_name, &asked, &mut bad).await?;
    Ok((bad, complete))
}

/// Cast them all at once; if that fails, each half, until the bad ones stand alone.
pub async fn by_halves(
    client: &Client,
    type_name: &str,
    values: &[Option<&str>],
    bad: &mut BTreeSet<usize>,
) -> AppResult<bool> {
    let sql = format!("SELECT count(v::{type_name}) FROM unnest($1::text[]) AS t(v)");
    let mut left = vec![(0, values.len())];
    while let Some((from, to)) = left.pop() {
        if from >= to || values[from..to].iter().all(Option::is_none) {
            continue;
        }
        if bad.len() >= MOST_ASKED {
            return Ok(false);
        }
        let part = &values[from..to];
        match client.query_typed(&sql, &[(&part, Type::TEXT_ARRAY)]).await {
            Ok(_) => {}
            // The connection, not the value.
            Err(e) if e.as_db_error().is_none() => return Err(e.into()),
            Err(_) if to - from == 1 => {
                bad.insert(from);
            }
            Err(_) => {
                let middle = from + (to - from) / 2;
                left.push((middle, to));
                left.push((from, middle));
            }
        }
    }
    Ok(true)
}

/// The values as the server will write them back: `t` is `true`, `1/2/2027` a date.
async fn as_written(
    client: &Client,
    type_name: &str,
    values: &[Option<&str>],
) -> Vec<Option<String>> {
    let sql = format!(
        "SELECT (v::{type_name})::text FROM unnest($1::text[]) WITH ORDINALITY AS t(v, o) ORDER BY o"
    );
    match client
        .query_typed(&sql, &[(&values, Type::TEXT_ARRAY)])
        .await
    {
        Ok(rows) if rows.len() == values.len() => rows
            .iter()
            .map(|r| r.try_get(0).unwrap_or_default())
            .collect(),
        // As they are in the file, then.
        _ => values.iter().map(|v| v.map(str::to_owned)).collect(),
    }
}

pub async fn check(client: &Client, request: CheckRequest) -> AppResult<ImportCheck> {
    let Plan {
        sources,
        columns,
        types,
        required,
        ..
    } = plan(client, &request.target).await?;
    let unit = unit_of(&request.path, &request.format);

    let (path, format, wanted) = (request.path, request.format, sources.clone());
    let (rows, more_rows) = tokio::task::spawn_blocking(move || -> AppResult<(Vec<Row>, bool)> {
        let mut rows = Vec::new();
        let outcome = read_file(
            &path,
            &format,
            Some(&wanted),
            CHECK_ROWS,
            BATCH,
            &AtomicBool::new(false),
            &Arc::new(AtomicU64::new(0)),
            &mut |batch| {
                rows.extend(batch);
                true
            },
        )?;
        Ok((rows, outcome.more))
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))??;

    let validates: bool = client.query_one(HAS_VALIDATION, &[]).await?.get(0);
    let mut preview = vec![vec![None; columns.len()]; rows.len().min(SHOWN)];
    let mut problems = Vec::new();
    let mut bad_rows = BTreeSet::new();
    for (i, type_name) in types.iter().enumerate() {
        let type_name = stored_as(type_name);
        // Said once, not for every value.
        let known: bool = client
            .query_typed(
                "SELECT to_regtype($1::text) IS NOT NULL",
                &[(&type_name, Type::TEXT)],
            )
            .await?
            .first()
            .is_some_and(|r| r.get(0));
        if !known {
            return Err(AppError::Validation(format!(
                "There is no type \"{type_name}\" (column \"{}\").",
                columns[i]
            )));
        }
        let mut invalid = BTreeSet::new();
        let mut complete = true;
        for (n, batch) in rows.chunks(BATCH).enumerate() {
            let values: Vec<Option<&str>> = batch.iter().map(|r| r.cells[i].as_deref()).collect();
            let (found, all) = bad_values(client, validates, type_name, &values).await?;
            invalid.extend(found.into_iter().map(|at| n * BATCH + at));
            if !all || invalid.len() >= MOST_ASKED && !validates {
                complete = false;
                break;
            }
        }
        let missing: BTreeSet<usize> = if required[i] {
            (0..rows.len())
                .filter(|r| rows[*r].cells[i].is_none())
                .collect()
        } else {
            BTreeSet::new()
        };

        let first: Vec<Option<&str>> = (0..preview.len())
            .map(|r| {
                rows[r].cells[i]
                    .as_deref()
                    .filter(|_| !invalid.contains(&r))
            })
            .collect();
        for (r, text) in as_written(client, type_name, &first)
            .await
            .into_iter()
            .enumerate()
        {
            preview[r][i] = if invalid.contains(&r) {
                rows[r].cells[i].clone()
            } else {
                text
            };
        }

        for (kind, found) in [
            (ImportProblemKind::Invalid, &invalid),
            (ImportProblemKind::Missing, &missing),
        ] {
            if found.is_empty() {
                continue;
            }
            bad_rows.extend(found.iter().copied());
            problems.push(ImportProblem {
                column: columns[i].clone(),
                source: sources[i].clone(),
                type_name: type_name.to_owned(),
                kind,
                rows: found.len() as f64,
                at_least: !complete && kind == ImportProblemKind::Invalid,
                preview_rows: found
                    .iter()
                    .take_while(|r| **r < SHOWN)
                    .map(|r| *r as u32)
                    .collect(),
                samples: found
                    .iter()
                    .take(SAMPLES)
                    .map(|r| ImportSample {
                        at: format!("{unit} {}", rows[*r].at),
                        value: rows[*r].cells[i]
                            .as_deref()
                            .map(|v| v.chars().take(200).collect()),
                    })
                    .collect(),
            });
        }
    }
    Ok(ImportCheck {
        rows: rows.len() as f64,
        more_rows,
        bad_rows: bad_rows.len() as f64,
        preview,
        problems,
    })
}
