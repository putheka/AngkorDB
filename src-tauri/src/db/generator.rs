//! Read what the test data generator needs from a table (ANG-105). Reading only: the catalog
//! queries, plus one read-only `SELECT` per foreign key to sample existing parent keys, each in
//! its own transaction that is rolled back and has a time limit.
//!
//! The second half writes the rows (ANG-108): in batches, as `text[]` parameters cast to each
//! column's type, all in one transaction that a stop or an error rolls back.

use std::sync::Arc;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use tokio_postgres::Client;
use tokio_postgres::types::ToSql;

use crate::db::introspect;
use crate::db::rows::quote_ident;
use crate::db::session::Session;
use crate::error::{AppError, AppResult};
use crate::models::generator::{
    CheckRule, GenerateRequest, GenerateState, GenerateStatus, GeneratorPlan, PlanCheck,
    PlanColumn, PlanForeignKey, UniqueSet,
};
use crate::models::schema::{ColumnIdentity, ObjectKind};

/// Parent keys read per foreign key.
pub const MAX_PARENT_KEYS: usize = 10_000;
const PARENT_TIMEOUT_MS: u32 = 5_000;
/// Rows in one `INSERT`.
pub const BATCH_ROWS: usize = 1_000;
/// The most rows one run writes.
pub const MAX_ROWS: usize = 100_000;

pub async fn generator_plan(
    client: &Client,
    schema: &str,
    table: &str,
) -> AppResult<GeneratorPlan> {
    let rel = client
        .query_opt(
            "SELECT c.oid, c.relkind::text
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = $1 AND c.relname = $2
                AND c.relkind IN ('r', 'p', 'f', 'v', 'm')",
            &[&schema, &table],
        )
        .await?
        .ok_or_else(|| AppError::NotFound(format!("table {schema}.{table}")))?;
    let oid: u32 = rel.get(0);
    let kind: String = rel.get(1);
    if kind != "r" && kind != "p" {
        return Err(AppError::Validation(format!(
            "{schema}.{table} is not a table: rows can only be generated for a table"
        )));
    }

    let columns = columns(client, oid).await?;
    let unique_sets = unique_sets(client, oid).await?;
    let checks = checks(client, oid).await?;
    let foreign_keys = foreign_keys(client, oid, schema, table).await?;
    Ok(GeneratorPlan {
        schema: schema.to_owned(),
        table: table.to_owned(),
        columns,
        unique_sets,
        checks,
        foreign_keys,
    })
}

async fn columns(client: &Client, oid: u32) -> AppResult<Vec<PlanColumn>> {
    // `b` is the type of a value (an array's element), `r` what it is built on (a domain's base
    // type). The type modifier of a domain's column is the domain's own.
    let rows = client
        .query(
            "SELECT a.attnum::int4, a.attname::text, format_type(a.atttypid, a.atttypmod),
                    r.typname::text, t.typcategory = 'A',
                    a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attidentity::text,
                    a.attgenerated::text,
                    CASE WHEN a.atttypmod = -1 AND b.typtype = 'd' THEN b.typtypmod
                         ELSE a.atttypmod END,
                    CASE WHEN r.typtype = 'e' THEN
                         ARRAY(SELECT e.enumlabel::text FROM pg_enum e
                                WHERE e.enumtypid = r.oid ORDER BY e.enumsortorder) END
               FROM pg_attribute a
               JOIN pg_type t ON t.oid = a.atttypid
               JOIN pg_type b ON b.oid = CASE WHEN t.typcategory = 'A' THEN t.typelem
                                              ELSE t.oid END
               JOIN pg_type r ON r.oid = CASE WHEN b.typtype = 'd' THEN b.typbasetype
                                              ELSE b.oid END
               LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
              WHERE a.attrelid = $1 AND a.attnum > 0 AND NOT a.attisdropped
              ORDER BY a.attnum",
            &[&oid],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let base_type: String = r.get(3);
            let typmod: i32 = r.get(9);
            let identity: String = r.get(7);
            let generated: String = r.get(8);
            let (max_length, precision, scale) = modifiers(&base_type, typmod);
            PlanColumn {
                position: u16::try_from(r.get::<_, i32>(0)).unwrap_or(0),
                name: r.get(1),
                type_name: r.get(2),
                base_type,
                is_array: r.get(4),
                nullable: !r.get::<_, bool>(5),
                default_value: r.get(6),
                identity: match identity.as_str() {
                    "a" => Some(ColumnIdentity::Always),
                    "d" => Some(ColumnIdentity::ByDefault),
                    _ => None,
                },
                generated: !generated.is_empty(),
                max_length,
                numeric_precision: precision,
                numeric_scale: scale,
                enum_labels: r.get(10),
            }
        })
        .collect())
}

/// Length, precision and scale from a type modifier (`atttypmod`): `-1` means none.
fn modifiers(base_type: &str, typmod: i32) -> (Option<u32>, Option<u32>, Option<u32>) {
    if typmod < 4 {
        return (None, None, None);
    }
    let value = typmod - 4;
    match base_type {
        "varchar" | "bpchar" => (u32::try_from(value).ok(), None, None),
        "numeric" => (
            None,
            u32::try_from((value >> 16) & 0xffff).ok(),
            u32::try_from(value & 0xffff).ok(),
        ),
        _ => (None, None, None),
    }
}

async fn unique_sets(client: &Client, oid: u32) -> AppResult<Vec<UniqueSet>> {
    // Indexes on expressions (an `indkey` of 0) can't be named by columns: they are left out.
    let rows = client
        .query(
            "SELECT ic.relname::text, i.indisprimary, i.indpred IS NOT NULL,
                    ARRAY(SELECT a.attname::text
                            FROM unnest(i.indkey::int2[]) WITH ORDINALITY k(n, o)
                            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n
                           WHERE o <= i.indnkeyatts
                           ORDER BY o)
               FROM pg_index i JOIN pg_class ic ON ic.oid = i.indexrelid
              WHERE i.indrelid = $1 AND i.indisunique AND i.indisvalid
                AND NOT (0::int2 = ANY (i.indkey::int2[]))
              ORDER BY i.indisprimary DESC, ic.relname",
            &[&oid],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| UniqueSet {
            name: r.get(0),
            primary: r.get(1),
            partial: r.get(2),
            columns: r.get(3),
        })
        .collect())
}

async fn checks(client: &Client, oid: u32) -> AppResult<Vec<PlanCheck>> {
    let rows = client
        .query(
            "SELECT c.conname::text, pg_get_constraintdef(c.oid),
                    ARRAY(SELECT a.attname::text
                            FROM unnest(c.conkey) WITH ORDINALITY k(n, o)
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n
                           ORDER BY o)
               FROM pg_constraint c
              WHERE c.conrelid = $1 AND c.contype = 'c'
              ORDER BY c.conname",
            &[&oid],
        )
        .await?;
    Ok(rows
        .iter()
        .map(|r| {
            let definition: String = r.get(1);
            let columns: Vec<String> = r.get(2);
            let (rules, understood) = parse_check(&definition, &columns);
            PlanCheck {
                name: r.get(0),
                definition,
                columns,
                rules,
                understood,
            }
        })
        .collect())
}

struct ForeignKeyRow {
    name: String,
    columns: Vec<String>,
    target_schema: String,
    target_table: String,
    target_columns: Vec<String>,
    target_oid: u32,
}

async fn foreign_keys(
    client: &Client,
    oid: u32,
    schema: &str,
    table: &str,
) -> AppResult<Vec<PlanForeignKey>> {
    let rows = client
        .query(
            "SELECT c.conname::text,
                    ARRAY(SELECT a.attname::text
                            FROM unnest(c.conkey) WITH ORDINALITY k(n, o)
                            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n
                           ORDER BY o),
                    tn.nspname::text, tc.relname::text,
                    ARRAY(SELECT a.attname::text
                            FROM unnest(c.confkey) WITH ORDINALITY k(n, o)
                            JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n
                           ORDER BY o),
                    c.confrelid
               FROM pg_constraint c
               JOIN pg_class tc ON tc.oid = c.confrelid
               JOIN pg_namespace tn ON tn.oid = tc.relnamespace
              WHERE c.conrelid = $1 AND c.contype = 'f'
              ORDER BY c.conname",
            &[&oid],
        )
        .await?;
    let found: Vec<ForeignKeyRow> = rows
        .iter()
        .map(|r| ForeignKeyRow {
            name: r.get(0),
            columns: r.get(1),
            target_schema: r.get(2),
            target_table: r.get(3),
            target_columns: r.get(4),
            target_oid: r.get(5),
        })
        .collect();

    let mut out = Vec::with_capacity(found.len());
    for key in found {
        let sample = parent_keys(client, &key).await;
        let (parent_keys, more_parents, problem) = match sample {
            Ok((keys, more)) => (keys, more, None),
            Err(message) => (Vec::new(), false, Some(message)),
        };
        out.push(PlanForeignKey {
            self_reference: key.target_oid == oid
                || (key.target_schema == schema && key.target_table == table),
            parents_empty: problem.is_none() && parent_keys.is_empty(),
            name: key.name,
            columns: key.columns,
            target_schema: key.target_schema,
            target_table: key.target_table,
            target_columns: key.target_columns,
            parent_keys,
            more_parents,
            problem,
        });
    }
    Ok(out)
}

/// Up to `MAX_PARENT_KEYS` existing keys of the target table, and whether there are more. A
/// failure (no permission on the parent, too slow) is the message to show, not an error: the
/// rest of the plan is still good.
async fn parent_keys(
    client: &Client,
    key: &ForeignKeyRow,
) -> Result<(Vec<Vec<String>>, bool), String> {
    let select = key
        .target_columns
        .iter()
        .map(|c| format!("{}::text", quote_ident(c)))
        .collect::<Vec<_>>()
        .join(", ");
    let not_null = key
        .target_columns
        .iter()
        .map(|c| format!("{} IS NOT NULL", quote_ident(c)))
        .collect::<Vec<_>>()
        .join(" AND ");
    let sql = format!(
        "SELECT {select} FROM {}.{} WHERE {not_null} LIMIT {}",
        quote_ident(&key.target_schema),
        quote_ident(&key.target_table),
        MAX_PARENT_KEYS + 1
    );
    let result = async {
        client.batch_execute("BEGIN READ ONLY").await?;
        client
            .batch_execute(&format!(
                "SET LOCAL statement_timeout = {PARENT_TIMEOUT_MS}"
            ))
            .await?;
        client.query(&sql, &[]).await
    }
    .await;
    // Whatever happened, give the connection back outside of the transaction.
    let _ = client.batch_execute("ROLLBACK").await;
    match result {
        Ok(rows) => {
            let more = rows.len() > MAX_PARENT_KEYS;
            let keys = rows
                .iter()
                .take(MAX_PARENT_KEYS)
                .map(|r| (0..key.target_columns.len()).map(|i| r.get(i)).collect())
                .collect();
            Ok((keys, more))
        }
        Err(e) if e.code().is_some_and(|c| c.code() == "57014") => Err(format!(
            "Reading {}.{} took longer than {} s.",
            key.target_schema,
            key.target_table,
            PARENT_TIMEOUT_MS / 1000
        )),
        Err(e) => Err(AppError::from(e).to_string()),
    }
}

// ---- Check constraints -------------------------------------------------------------------------

/// The simple parts of a check, as `pg_get_constraintdef` prints it: `CHECK ((qty > 0))`,
/// `CHECK (((a >= 0) AND (a <= 100)))`, `CHECK ((s = ANY (ARRAY['a'::text, 'b'::text])))`.
/// The second value says whether the rules are the whole check.
pub fn parse_check(definition: &str, columns: &[String]) -> (Vec<CheckRule>, bool) {
    let mut text = definition.trim();
    text = text.strip_prefix("CHECK").unwrap_or(text).trim();
    loop {
        let shorter = text
            .strip_suffix("NOT VALID")
            .or_else(|| text.strip_suffix("NO INHERIT"))
            .map(str::trim_end);
        match shorter {
            Some(s) => text = s,
            None => break,
        }
    }
    let mut rules = Vec::new();
    let mut understood = true;
    for term in split_top_level(strip_parens(text), " AND ") {
        match parse_term(strip_parens(term), columns) {
            Some(mut found) => rules.append(&mut found),
            None => understood = false,
        }
    }
    (rules, understood)
}

/// `(x)` → `x`, as long as the outer parentheses belong together.
fn strip_parens(mut s: &str) -> &str {
    s = s.trim();
    while s.starts_with('(') && s.ends_with(')') && closes_at_end(s) {
        s = s[1..s.len() - 1].trim();
    }
    s
}

/// The `(` at the start is closed by the `)` at the end, not before.
fn closes_at_end(s: &str) -> bool {
    let mut depth = 0i32;
    let mut quoted = false;
    for (i, ch) in s.char_indices() {
        match ch {
            '\'' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => {
                depth -= 1;
                if depth == 0 {
                    return i == s.len() - 1;
                }
            }
            _ => {}
        }
    }
    false
}

/// Split at `separator` where it is outside quotes and parentheses.
fn split_top_level<'a>(s: &'a str, separator: &str) -> Vec<&'a str> {
    let mut parts = Vec::new();
    let (mut depth, mut quoted, mut start) = (0i32, false, 0usize);
    let mut i = 0;
    while i < s.len() {
        let rest = &s[i..];
        let ch = rest.chars().next().unwrap_or(' ');
        if ch == '\'' {
            quoted = !quoted;
        } else if !quoted {
            if ch == '(' || ch == '[' {
                depth += 1;
            } else if ch == ')' || ch == ']' {
                depth -= 1;
            } else if depth == 0 && rest.starts_with(separator) {
                parts.push(&s[start..i]);
                i += separator.len();
                start = i;
                continue;
            }
        }
        i += ch.len_utf8();
    }
    parts.push(&s[start..]);
    parts
}

/// A column name, quoted or not, at the start of `s`; and what follows it.
fn take_column<'a>(s: &'a str, columns: &[String]) -> Option<(String, &'a str)> {
    let (name, rest) = if let Some(quoted) = s.strip_prefix('"') {
        let end = quoted.find('"')?;
        (quoted[..end].to_owned(), &quoted[end + 1..])
    } else {
        let end = s
            .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
            .unwrap_or(s.len());
        (s[..end].to_owned(), &s[end..])
    };
    (columns.contains(&name)).then_some((name, rest.trim_start()))
}

/// One literal: `0`, `(0)::numeric`, `-1.5`, `'abc'::text`. `(text, is_quoted)`.
fn parse_literal(s: &str) -> Option<(String, bool)> {
    let s = strip_parens(s);
    if let Some(body) = s.strip_prefix('\'') {
        // Up to the closing quote (`''` is one quote inside), then only a cast may follow.
        let mut value = String::new();
        let mut chars = body.char_indices().peekable();
        while let Some((i, ch)) = chars.next() {
            if ch == '\'' {
                if matches!(chars.peek(), Some((_, '\''))) {
                    value.push('\'');
                    chars.next();
                    continue;
                }
                let rest = body[i + 1..].trim();
                return (rest.is_empty() || rest.starts_with("::")).then_some((value, true));
            }
            value.push(ch);
        }
        return None;
    }
    let number = strip_parens(s.split("::").next().unwrap_or(s));
    let digits = number.strip_prefix('-').unwrap_or(number);
    let valid = !digits.is_empty()
        && digits.chars().filter(|c| *c == '.').count() <= 1
        && digits.chars().all(|c| c.is_ascii_digit() || c == '.')
        && digits.chars().any(|c| c.is_ascii_digit());
    valid.then(|| (number.to_owned(), false))
}

fn parse_term(term: &str, columns: &[String]) -> Option<Vec<CheckRule>> {
    let (column, rest) = take_column(term, columns)?;
    if let Some(list) = rest
        .strip_prefix("= ANY (ARRAY[")
        .and_then(|r| r.strip_suffix("])"))
    {
        let mut values = Vec::new();
        let mut text = false;
        for item in split_top_level(list, ",") {
            let (value, quoted) = parse_literal(item)?;
            text = quoted;
            values.push(value);
        }
        return (!values.is_empty()).then(|| {
            vec![CheckRule::OneOf {
                column,
                values,
                text,
            }]
        });
    }
    for (op, inclusive) in [
        (">=", true),
        ("<=", true),
        (">", false),
        ("<", false),
        ("=", true),
    ] {
        let Some(value) = rest.strip_prefix(op) else {
            continue;
        };
        let (value, text) = parse_literal(value)?;
        return Some(vec![match op {
            ">=" | ">" => CheckRule::Min {
                column,
                value,
                text,
                inclusive,
            },
            "<=" | "<" => CheckRule::Max {
                column,
                value,
                text,
                inclusive,
            },
            _ => CheckRule::OneOf {
                column,
                values: vec![value],
                text,
            },
        }]);
    }
    None
}

// ---- writing the rows ------------------------------------------------------------------------

/// A running (or finished) write, shared between the task that does it and whoever asks.
pub struct GenerateJob {
    status: StdMutex<GenerateStatus>,
    written: AtomicU32,
    cancel: AtomicBool,
}

impl GenerateJob {
    pub fn new(rows_total: u32) -> Self {
        Self {
            status: StdMutex::new(GenerateStatus {
                state: GenerateState::Running,
                rows_total,
                rows_written: 0,
                table: None,
                error: None,
            }),
            written: AtomicU32::new(0),
            cancel: AtomicBool::new(false),
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, GenerateStatus> {
        self.status.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn snapshot(&self) -> GenerateStatus {
        let mut status = self.lock().clone();
        if status.state == GenerateState::Running {
            status.rows_written = self.written.load(Ordering::Relaxed);
        }
        status
    }

    /// Stop before the next batch; nothing is kept.
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    pub fn finish(&self, result: AppResult<()>) {
        let mut status = self.lock();
        match result {
            Ok(()) if self.cancelled() => {
                status.state = GenerateState::Cancelled;
                status.rows_written = 0;
            }
            Ok(()) => {
                status.state = GenerateState::Done;
                status.rows_written = self.written.load(Ordering::Relaxed);
            }
            Err(e) => {
                status.state = GenerateState::Failed;
                status.rows_written = 0;
                status.error = Some((&e).into());
            }
        }
    }
}

/// The writes of this run, by id.
#[derive(Default)]
pub struct Generates {
    jobs: StdMutex<Vec<(String, Arc<GenerateJob>)>>,
}

impl Generates {
    const KEEP: usize = 20;

    pub fn add(&self, id: String, job: Arc<GenerateJob>) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        jobs.push((id, job));
        while jobs.len() > Self::KEEP {
            match jobs
                .iter()
                .position(|(_, j)| j.snapshot().state != GenerateState::Running)
            {
                Some(i) => {
                    jobs.remove(i);
                }
                None => break,
            }
        }
    }

    pub fn get(&self, id: &str) -> Option<Arc<GenerateJob>> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(i, _)| i == id)
            .map(|(_, j)| Arc::clone(j))
    }
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

/// The table's columns checked against the request: the relation to write to, and the type each
/// column's text is cast to.
struct Target {
    relation: String,
    label: String,
    types: Vec<String>,
}

/// What is refused before anything is sent: a table that isn't one, a column that doesn't exist
/// or can't be written, a row of the wrong length, too many rows.
async fn target(client: &Client, request: &GenerateRequest) -> AppResult<Target> {
    if request.columns.is_empty() {
        return Err(invalid("Choose a generator for at least one column."));
    }
    if request.rows.is_empty() {
        return Err(invalid("There are no rows to write."));
    }
    if request.rows.len() > MAX_ROWS {
        return Err(invalid(format!(
            "At most {MAX_ROWS} rows can be generated at once."
        )));
    }
    if let Some(i) = request
        .rows
        .iter()
        .position(|r| r.len() != request.columns.len())
    {
        return Err(invalid(format!(
            "Row {} has {} values for {} columns.",
            i + 1,
            request.rows[i].len(),
            request.columns.len()
        )));
    }
    let desc = introspect::describe_table(client, &request.schema, &request.table).await?;
    if !matches!(desc.kind, ObjectKind::Table | ObjectKind::PartitionedTable) {
        return Err(invalid(format!(
            "{}.{} is not a table: rows can only be generated for a table",
            request.schema, request.table
        )));
    }
    let mut types = Vec::new();
    for (i, name) in request.columns.iter().enumerate() {
        let info = desc
            .columns
            .iter()
            .find(|c| &c.name == name)
            .ok_or_else(|| invalid(format!("{} has no column \"{name}\".", request.table)))?;
        if info.generated {
            return Err(invalid(format!(
                "\"{name}\" is generated: it can't be written."
            )));
        }
        if request.columns[..i].contains(name) {
            return Err(invalid(format!("\"{name}\" is listed twice.")));
        }
        types.push(info.type_name.clone());
    }
    Ok(Target {
        relation: format!(
            "{}.{}",
            quote_ident(&request.schema),
            quote_ident(&request.table)
        ),
        label: format!("{}.{}", request.schema, request.table),
        types,
    })
}

/// Write the rows. Returns when they are all written and committed, it was stopped (nothing is
/// kept) or it failed (nothing is kept).
pub async fn run(
    session: &Session,
    job: &GenerateJob,
    id: &str,
    request: &GenerateRequest,
) -> AppResult<()> {
    let tab = format!("generate:{id}");
    let client = session.tab_client(&tab).await?;
    let result = write_all(&client, job, request).await;
    // Whatever happened, the transaction does not go on.
    let _ = client.batch_execute("ROLLBACK").await;
    session.close_tab(&tab).await;
    result
}

/// `INSERT INTO t (a, b) SELECT v1::int4, v2::text FROM unnest($1::text[], $2::text[]) AS u(v1, v2)`:
/// the values travel as parameters; only quoted names and the catalog's own type names are in the
/// text.
fn insert_statement(relation: &str, columns: &[String], types: &[String]) -> String {
    let names = columns
        .iter()
        .map(|c| quote_ident(c))
        .collect::<Vec<_>>()
        .join(", ");
    let casts = types
        .iter()
        .enumerate()
        .map(|(i, t)| format!("v{}::{t}", i + 1))
        .collect::<Vec<_>>()
        .join(", ");
    let arrays = (1..=types.len())
        .map(|i| format!("${i}::text[]"))
        .collect::<Vec<_>>()
        .join(", ");
    let aliases = (1..=types.len())
        .map(|i| format!("v{i}"))
        .collect::<Vec<_>>()
        .join(", ");
    format!("INSERT INTO {relation} ({names}) SELECT {casts} FROM unnest({arrays}) AS u({aliases})")
}

async fn write_all(client: &Client, job: &GenerateJob, request: &GenerateRequest) -> AppResult<()> {
    let target = target(client, request).await?;
    job.lock().table = Some(target.label.clone());
    let insert = insert_statement(&target.relation, &request.columns, &target.types);

    client.batch_execute("BEGIN").await?;
    for batch in request.rows.chunks(BATCH_ROWS) {
        if job.cancelled() {
            return Ok(());
        }
        // One array per column, one value per row.
        let arrays: Vec<Vec<Option<String>>> = (0..request.columns.len())
            .map(|c| batch.iter().map(|row| row[c].clone()).collect())
            .collect();
        let params: Vec<&(dyn ToSql + Sync)> =
            arrays.iter().map(|a| a as &(dyn ToSql + Sync)).collect();
        client.execute(&insert, &params).await?;
        job.written.fetch_add(batch.len() as u32, Ordering::Relaxed);
    }
    if job.cancelled() {
        return Ok(());
    }
    client.batch_execute("COMMIT").await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_insert_casts_each_array_to_the_column_type_and_holds_no_values() {
        let sql = insert_statement(
            "public.order_items",
            &["order_id".to_owned(), "Unit Price".to_owned()],
            &["bigint".to_owned(), "numeric(12,2)".to_owned()],
        );
        assert_eq!(
            sql,
            "INSERT INTO public.order_items (\"order_id\", \"Unit Price\") \
             SELECT v1::bigint, v2::numeric(12,2) \
             FROM unnest($1::text[], $2::text[]) AS u(v1, v2)"
        );
    }

    fn cols(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| (*n).to_owned()).collect()
    }

    fn min(column: &str, value: &str, inclusive: bool) -> CheckRule {
        CheckRule::Min {
            column: column.into(),
            value: value.into(),
            text: false,
            inclusive,
        }
    }

    #[test]
    fn a_bound_is_read_with_or_without_its_cast() {
        assert_eq!(
            parse_check("CHECK ((qty > 0))", &cols(&["qty"])),
            (vec![min("qty", "0", false)], true)
        );
        assert_eq!(
            parse_check("CHECK ((price >= (0)::numeric))", &cols(&["price"])),
            (vec![min("price", "0", true)], true)
        );
        assert!(parse_check("CHECK ((delta > '-1.5'::numeric))", &cols(&["delta"])).1);
        assert_eq!(
            parse_check("CHECK ((t >= (-3)))", &cols(&["t"])).0,
            vec![min("t", "-3", true)]
        );
    }

    #[test]
    fn a_range_is_two_rules_and_a_list_is_one() {
        let (rules, understood) = parse_check("CHECK (((a >= 0) AND (a <= 100)))", &cols(&["a"]));
        assert!(understood);
        assert_eq!(
            rules,
            vec![
                min("a", "0", true),
                CheckRule::Max {
                    column: "a".into(),
                    value: "100".into(),
                    text: false,
                    inclusive: true
                }
            ]
        );
        let (rules, understood) = parse_check(
            "CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'it''s'::text])))",
            &cols(&["status"]),
        );
        assert!(understood);
        assert_eq!(
            rules,
            vec![CheckRule::OneOf {
                column: "status".into(),
                values: vec!["pending".into(), "paid".into(), "it's".into()],
                text: true
            }]
        );
    }

    #[test]
    fn text_bounds_and_quoted_columns_work() {
        let (rules, understood) =
            parse_check("CHECK ((\"Born\" >= '2000-01-01'::date))", &cols(&["Born"]));
        assert!(understood);
        assert_eq!(
            rules,
            vec![CheckRule::Min {
                column: "Born".into(),
                value: "2000-01-01".into(),
                text: true,
                inclusive: true
            }]
        );
    }

    #[test]
    fn what_cannot_be_read_is_said_so_and_the_rest_is_kept() {
        // A function, two columns, an OR: none of them is a rule.
        for def in [
            "CHECK ((char_length((name)::text) > 0))",
            "CHECK ((lo < hi))",
            "CHECK (((a > 0) OR (b > 0)))",
            "CHECK ((a > 0) AND (a <> 5))",
        ] {
            let (_, understood) = parse_check(def, &cols(&["name", "lo", "hi", "a", "b"]));
            assert!(!understood, "{def}");
        }
        // One readable part of a mixed check is still a true statement about every row.
        let (rules, understood) = parse_check("CHECK (((a > 0) AND (a <> 5)))", &cols(&["a"]));
        assert_eq!(rules, vec![min("a", "0", false)]);
        assert!(!understood);
        // A column that isn't one of the check's own can't be a rule.
        assert!(!parse_check("CHECK ((ghost > 0))", &cols(&["a"])).1);
    }

    #[test]
    fn not_valid_and_no_inherit_do_not_matter() {
        let (rules, understood) = parse_check("CHECK ((qty > 0)) NOT VALID", &cols(&["qty"]));
        assert!(understood && rules.len() == 1);
        let (rules, _) = parse_check("CHECK ((qty > 0)) NO INHERIT", &cols(&["qty"]));
        assert_eq!(rules.len(), 1);
    }

    #[test]
    fn type_modifiers_become_length_precision_and_scale() {
        assert_eq!(modifiers("varchar", 104), (Some(100), None, None));
        assert_eq!(modifiers("bpchar", 12), (Some(8), None, None));
        // numeric(12,2): ((12 << 16) | 2) + 4
        assert_eq!(
            modifiers("numeric", (12 << 16) + 2 + 4),
            (None, Some(12), Some(2))
        );
        assert_eq!(modifiers("numeric", -1), (None, None, None));
        assert_eq!(modifiers("int4", 4), (None, None, None));
    }
}
