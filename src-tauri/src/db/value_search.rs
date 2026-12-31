//! Looking for one value in every column of a schema that could hold it (ANG-102).
//!
//! Only reading: each table is searched with one `SELECT` in a read-only transaction that is
//! rolled back, with a time limit, so a huge table is reported and skipped instead of holding up
//! the rest. The value is always a bound parameter, never part of the SQL. Which columns are
//! asked depends on what the value can be: text is looked for in text columns, a number only in
//! number columns (compared as a number, so `1.50` finds `1.5`), a uuid only in uuid columns.

use std::sync::Arc;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicBool, Ordering};

use tokio_postgres::types::{ToSql, Type};
use tokio_postgres::{Client, Row};

use crate::db::rows::quote_ident;
use crate::db::session::Session;
use crate::error::{AppError, AppResult};
use crate::models::value_search::{
    CellMatch, ColumnMatch, RowMatch, SkipReason, SkippedTable, TableMatch, TableProblem,
    ValueMatch, ValueSearchRequest, ValueSearchState, ValueSearchStatus,
};

/// Rows counted per table. Past this the table says "more".
pub const MAX_COUNT: i64 = 1_000;
/// Rows of a table that are read back to show.
const SAMPLE_ROWS: i64 = 20;
const DEFAULT_TIMEOUT_MS: u32 = 5_000;
const MIN_TIMEOUT_MS: u32 = 100;
const MAX_TIMEOUT_MS: u32 = 600_000;
const MAX_VALUE_CHARS: usize = 1_000;
/// Characters of a cell that are sent back.
const CELL_CHARS: i32 = 200;
/// Other fields shown with a row, and how many are read to find that many with something in them.
const ABOUT: usize = 3;
const ABOUT_READ: usize = 8;
const ABOUT_CHARS: i32 = 80;

/// Columns that usually name a row, best first. The same as `rowTitle.ts`.
const NAMES: [&str; 8] = [
    "name",
    "full_name",
    "display_name",
    "title",
    "label",
    "username",
    "email",
    "slug",
];

/// The columns to know a row by: what names it, then the others in their order. Not the key,
/// which is shown anyway, and not what is long or unreadable.
fn about_columns(columns: &[(String, String)], keys: &[String]) -> Vec<String> {
    let rank = |name: &str| {
        let name = name.to_lowercase();
        let like_a_name = ["name", "title", "email"].iter().any(|n| name.contains(n));
        NAMES
            .iter()
            .position(|n| *n == name)
            .unwrap_or(if like_a_name {
                NAMES.len()
            } else {
                NAMES.len() + 1
            })
    };
    let mut fit: Vec<&String> = columns
        .iter()
        .filter(|(name, type_name)| {
            !keys.contains(name)
                && !type_name.starts_with('_')
                && !matches!(
                    type_name.as_str(),
                    "bytea" | "json" | "jsonb" | "xml" | "tsvector"
                )
        })
        .map(|(name, _)| name)
        .collect();
    fit.sort_by_key(|name| rank(name));
    fit.into_iter().take(ABOUT_READ).cloned().collect()
}

/// What a column holds, as far as comparing it with a value goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnKind {
    Text,
    Integer,
    Decimal,
    Float,
    Uuid,
    Json,
}

/// The kind of a column from its (base) type name, `None` for a type that is not searched.
pub fn kind_of(type_name: &str, is_enum: bool) -> Option<ColumnKind> {
    if is_enum {
        return Some(ColumnKind::Text);
    }
    Some(match type_name {
        "text" | "varchar" | "bpchar" | "name" | "citext" | "char" => ColumnKind::Text,
        "int2" | "int4" | "int8" => ColumnKind::Integer,
        "numeric" => ColumnKind::Decimal,
        "float4" | "float8" => ColumnKind::Float,
        "uuid" => ColumnKind::Uuid,
        "json" | "jsonb" => ColumnKind::Json,
        _ => return None,
    })
}

/// A plain decimal number: an optional sign, digits, and optionally a point and digits.
fn is_decimal(text: &str) -> bool {
    let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
    let (whole, fraction) = digits.split_once('.').unwrap_or((digits, "0"));
    !whole.is_empty()
        && !fraction.is_empty()
        && whole.bytes().all(|b| b.is_ascii_digit())
        && fraction.bytes().all(|b| b.is_ascii_digit())
}

/// One column to ask, and the condition that says a row holds the value in it. `$1` is the value
/// as typed, `$2` the same without spaces around it (for numbers and uuids).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Predicate {
    pub column: String,
    pub sql: String,
}

/// The conditions to ask of these columns for this value. Empty when none of them could hold it.
pub fn predicates(
    columns: &[(String, ColumnKind)],
    value: &str,
    request: &ValueSearchRequest,
) -> Vec<Predicate> {
    let trimmed = value.trim();
    let integer = trimmed.parse::<i64>().is_ok();
    let decimal = is_decimal(trimmed);
    let float = trimmed.parse::<f64>().is_ok_and(f64::is_finite);
    let uuid = uuid::Uuid::parse_str(trimmed).is_ok();

    columns
        .iter()
        .filter_map(|(name, kind)| {
            let col = quote_ident(name);
            let text = format!("{col}::text");
            let sql = match kind {
                ColumnKind::Text | ColumnKind::Json => {
                    if *kind == ColumnKind::Json
                        && !(request.include_json && request.mode == ValueMatch::Contains)
                    {
                        return None;
                    }
                    match (request.mode, request.case_sensitive) {
                        (ValueMatch::Exact, true) => format!("{text} = $1"),
                        (ValueMatch::Exact, false) => format!("lower({text}) = lower($1)"),
                        (ValueMatch::Contains, true) => format!("strpos({text}, $1) > 0"),
                        (ValueMatch::Contains, false) => {
                            format!("strpos(lower({text}), lower($1)) > 0")
                        }
                    }
                }
                ColumnKind::Integer if integer => format!("{col} = $2::int8"),
                ColumnKind::Decimal if decimal => format!("{col} = $2::numeric"),
                ColumnKind::Float if float => format!("{col} = $2::float8"),
                ColumnKind::Uuid if uuid => format!("{col} = $2::uuid"),
                _ => return None,
            };
            Some(Predicate {
                column: name.clone(),
                sql,
            })
        })
        .collect()
}

/// The statements that count and read the rows of one table that hold the value.
fn statements(
    schema: &str,
    table: &str,
    key_columns: &[String],
    about: &[String],
    found: &[Predicate],
) -> (String, String) {
    let from = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let any = found
        .iter()
        .map(|p| format!("({})", p.sql))
        .collect::<Vec<_>>()
        .join(" OR ");
    let used = found
        .iter()
        .map(|p| quote_ident(&p.column))
        .collect::<Vec<_>>()
        .join(", ");
    let per_column = found
        .iter()
        .map(|p| format!("count(*) FILTER (WHERE {})", p.sql))
        .collect::<Vec<_>>()
        .join(", ");
    let count = format!(
        "SELECT count(*), {per_column} FROM (SELECT {used} FROM {from} WHERE {any} LIMIT {}) s",
        MAX_COUNT + 1
    );

    let keys: String = key_columns
        .iter()
        .map(|k| format!("{}::text, ", quote_ident(k)))
        .collect();
    let cells = found
        .iter()
        .map(|p| {
            format!(
                "CASE WHEN {} THEN left({}::text, {CELL_CHARS}) END",
                p.sql,
                quote_ident(&p.column)
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let others = about
        .iter()
        .map(|name| format!("left({}::text, {ABOUT_CHARS})", quote_ident(name)))
        .collect::<Vec<_>>()
        .join(", ");
    let rows = format!(
        "SELECT {keys}ARRAY[{cells}]::text[], ARRAY[{others}]::text[] FROM {from} WHERE {any} \
         LIMIT {SAMPLE_ROWS}"
    );
    (count, rows)
}

/// A search that runs (or ran), shared between the task that does it and whoever asks.
pub struct ValueSearchJob {
    status: StdMutex<ValueSearchStatus>,
    cancel: AtomicBool,
    tab: String,
}

impl ValueSearchJob {
    /// `tab` is the connection of the session the search reads with, so it can be interrupted.
    pub fn new(tab: String) -> Self {
        Self {
            status: StdMutex::new(ValueSearchStatus {
                state: ValueSearchState::Running,
                tables_done: 0,
                tables_total: 0,
                current: None,
                skipped: Vec::new(),
                matches: Vec::new(),
                problems: Vec::new(),
                error: None,
            }),
            cancel: AtomicBool::new(false),
            tab,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, ValueSearchStatus> {
        self.status.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn snapshot(&self) -> ValueSearchStatus {
        self.lock().clone()
    }

    /// The tab of the session the search reads with.
    pub fn tab(&self) -> &str {
        &self.tab
    }

    /// Ask the search to stop: after the table it is on, or sooner when its query is cancelled.
    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::SeqCst)
    }

    /// Record how it ended.
    pub fn finish(&self, result: AppResult<()>) {
        let mut status = self.lock();
        status.current = None;
        match result {
            Ok(()) if self.cancelled() => status.state = ValueSearchState::Cancelled,
            Ok(()) => status.state = ValueSearchState::Done,
            Err(e) => {
                status.state = ValueSearchState::Failed;
                status.error = Some((&e).into());
            }
        }
    }
}

/// A table of the schema and what is searched in it.
struct Candidate {
    table: String,
    key_columns: Vec<String>,
    columns: Vec<(String, ColumnKind)>,
    /// Every column with its (base) type.
    all: Vec<(String, String)>,
    readable: bool,
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

fn check(request: &ValueSearchRequest) -> AppResult<()> {
    if request.value.trim().is_empty() {
        return Err(invalid("Type a value to look for."));
    }
    if request.value.contains('\0') {
        return Err(invalid("The value can't contain a null character."));
    }
    if request.value.chars().count() > MAX_VALUE_CHARS {
        return Err(invalid(format!(
            "The value can be at most {MAX_VALUE_CHARS} characters."
        )));
    }
    Ok(())
}

/// The tables of the schema with the columns that could be asked, in name order.
async fn candidates(client: &Client, schema: &str) -> AppResult<Vec<Candidate>> {
    let rows = client
        .query(
            "SELECT c.relname::text, a.attname::text, bt.typname::text, bt.typtype = 'e',
                    COALESCE(pk.cols, '{}'), has_table_privilege(c.oid, 'SELECT')
               FROM pg_class c
               JOIN pg_namespace n ON n.oid = c.relnamespace
               JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
               JOIN pg_type t ON t.oid = a.atttypid
               JOIN pg_type bt ON bt.oid = CASE WHEN t.typtype = 'd' THEN t.typbasetype ELSE t.oid END
               LEFT JOIN LATERAL (
                    SELECT array_agg(pa.attname::text ORDER BY k.ord)
                      FROM pg_index i
                      CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY k(attnum, ord)
                      JOIN pg_attribute pa ON pa.attrelid = i.indrelid AND pa.attnum = k.attnum
                     WHERE i.indrelid = c.oid AND i.indisprimary
               ) pk(cols) ON true
              WHERE n.nspname = $1
                AND c.relkind IN ('r', 'p', 'm')
                AND NOT c.relispartition
              ORDER BY c.relname, a.attnum",
            &[&schema],
        )
        .await?;
    let mut tables: Vec<Candidate> = Vec::new();
    for row in &rows {
        let table: String = row.get(0);
        if tables.last().is_none_or(|t| t.table != table) {
            tables.push(Candidate {
                table,
                key_columns: row.get(4),
                columns: Vec::new(),
                all: Vec::new(),
                readable: row.get(5),
            });
        }
        let type_name: String = row.get(2);
        if let Some(last) = tables.last_mut() {
            if let Some(kind) = kind_of(&type_name, row.get(3)) {
                last.columns.push((row.get(1), kind));
            }
            last.all.push((row.get(1), type_name));
        }
    }
    Ok(tables)
}

/// Search the schema for the value. Returns when it is done, was cancelled or failed.
pub async fn run(
    session: &Session,
    job: &ValueSearchJob,
    request: &ValueSearchRequest,
) -> AppResult<()> {
    check(request)?;
    let timeout = request
        .table_timeout_ms
        .unwrap_or(DEFAULT_TIMEOUT_MS)
        .clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);

    let meta = session.meta().await?;
    let all = candidates(&meta, &request.schema).await?;
    drop(meta);
    let mut work = Vec::new();
    let mut skipped = Vec::new();
    for candidate in all {
        if !request.tables.is_empty() && !request.tables.contains(&candidate.table) {
            continue;
        }
        let found = if candidate.readable {
            predicates(&candidate.columns, &request.value, request)
        } else {
            Vec::new()
        };
        if found.is_empty() {
            skipped.push(SkippedTable {
                reason: if candidate.readable {
                    SkipReason::NoColumn
                } else {
                    SkipReason::NotAllowed
                },
                table: candidate.table,
            });
        } else {
            work.push((candidate, found));
        }
    }
    {
        let mut status = job.lock();
        status.tables_total = u32::try_from(work.len()).unwrap_or(u32::MAX);
        status.skipped = skipped;
    }

    let client = session.tab_client(job.tab()).await?;
    let mut result = Ok(());
    for (candidate, found) in &work {
        if job.cancelled() {
            break;
        }
        job.lock().current = Some(format!("{}.{}", request.schema, candidate.table));
        match search_table(&client, request, candidate, found, timeout).await {
            Ok(Some(found)) => job.lock().matches.push(found),
            Ok(None) => {}
            Err(_) if job.cancelled() => break,
            Err(e) if client.is_closed() => {
                result = Err(e.into());
                break;
            }
            Err(e) => job.lock().problems.push(TableProblem {
                schema: request.schema.clone(),
                table: candidate.table.clone(),
                timed_out: e.code().is_some_and(|c| c.code() == "57014"),
                message: e
                    .as_db_error()
                    .map_or_else(|| e.to_string(), |d| d.message().to_owned()),
            }),
        }
        job.lock().tables_done += 1;
    }
    session.close_tab(job.tab()).await;
    result
}

/// One table: the rows that hold the value, or `None` when there are none.
async fn search_table(
    client: &Client,
    request: &ValueSearchRequest,
    candidate: &Candidate,
    found: &[Predicate],
    timeout_ms: u32,
) -> Result<Option<TableMatch>, tokio_postgres::Error> {
    let about = about_columns(&candidate.all, &candidate.key_columns);
    let (count_sql, rows_sql) = statements(
        &request.schema,
        &candidate.table,
        &candidate.key_columns,
        &about,
        found,
    );
    let trimmed = request.value.trim().to_owned();
    let values: [&(dyn ToSql + Sync); 2] = [&request.value, &trimmed];
    let types = [Type::TEXT, Type::TEXT];

    client.batch_execute("BEGIN READ ONLY").await?;
    let outcome = async {
        client
            .batch_execute(&format!("SET LOCAL statement_timeout = {timeout_ms}"))
            .await?;
        let counts = client.prepare_typed(&count_sql, &types).await?;
        let counted = client.query_one(&counts, &values).await?;
        let total: i64 = counted.get(0);
        if total == 0 {
            return Ok(None);
        }
        let columns = found
            .iter()
            .enumerate()
            .filter_map(|(i, p)| {
                let rows: i64 = counted.get(i + 1);
                (rows > 0).then(|| ColumnMatch {
                    column: p.column.clone(),
                    rows: u32::try_from(rows.min(MAX_COUNT)).unwrap_or(0),
                })
            })
            .collect();
        let read = client.prepare_typed(&rows_sql, &types).await?;
        let sample = client
            .query(&read, &values)
            .await?
            .iter()
            .map(|row| row_match(row, candidate.key_columns.len(), found, &about))
            .collect();
        Ok(Some(TableMatch {
            schema: request.schema.clone(),
            table: candidate.table.clone(),
            key_columns: candidate.key_columns.clone(),
            columns,
            rows: u32::try_from(total.min(MAX_COUNT)).unwrap_or(0),
            more: total > MAX_COUNT,
            sample,
        }))
    }
    .await;
    let _ = client.batch_execute("ROLLBACK").await;
    outcome
}

fn row_match(row: &Row, keys: usize, found: &[Predicate], about: &[String]) -> RowMatch {
    let cells: Vec<Option<String>> = row.get(keys);
    let others: Vec<Option<String>> = row.get(keys + 1);
    let hit = |name: &String| {
        let mut asked = found.iter().zip(&cells);
        asked.any(|(p, cell)| p.column == *name && cell.is_some())
    };
    let about = about
        .iter()
        .zip(others)
        .filter(|(name, _)| !hit(name))
        .filter_map(|(name, value)| {
            let value = value.filter(|v| !v.trim().is_empty())?;
            Some(CellMatch {
                column: name.clone(),
                value,
            })
        })
        .take(ABOUT)
        .collect();
    RowMatch {
        about,
        key: (0..keys).map(|i| row.get(i)).collect(),
        cells: cells
            .into_iter()
            .zip(found)
            .filter_map(|(value, p)| {
                value.map(|value| CellMatch {
                    column: p.column.clone(),
                    value,
                })
            })
            .collect(),
    }
}

/// The searches of this app run, by id.
#[derive(Default)]
pub struct ValueSearches {
    jobs: StdMutex<Vec<(String, Arc<ValueSearchJob>)>>,
}

impl ValueSearches {
    /// How many finished searches to remember.
    const KEEP: usize = 10;

    pub fn add(&self, id: String, job: Arc<ValueSearchJob>) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        jobs.push((id, job));
        while jobs.len() > Self::KEEP {
            // Forget the oldest that is no longer running.
            match jobs
                .iter()
                .position(|(_, j)| j.snapshot().state != ValueSearchState::Running)
            {
                Some(i) => {
                    jobs.remove(i);
                }
                None => break,
            }
        }
    }

    pub fn get(&self, id: &str) -> Option<Arc<ValueSearchJob>> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(i, _)| i == id)
            .map(|(_, j)| Arc::clone(j))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(value: &str, mode: ValueMatch, case_sensitive: bool) -> ValueSearchRequest {
        ValueSearchRequest {
            schema: "public".into(),
            value: value.into(),
            mode,
            case_sensitive,
            include_json: false,
            tables: Vec::new(),
            table_timeout_ms: None,
        }
    }

    fn all_kinds() -> Vec<(String, ColumnKind)> {
        [
            ("t", ColumnKind::Text),
            ("i", ColumnKind::Integer),
            ("n", ColumnKind::Decimal),
            ("f", ColumnKind::Float),
            ("u", ColumnKind::Uuid),
            ("j", ColumnKind::Json),
        ]
        .map(|(name, kind)| (name.to_owned(), kind))
        .to_vec()
    }

    fn asked(value: &str, request: &ValueSearchRequest) -> Vec<String> {
        predicates(&all_kinds(), value, request)
            .into_iter()
            .map(|p| p.column)
            .collect()
    }

    #[test]
    fn types_are_sorted_into_what_is_searched() {
        for (name, kind) in [
            ("text", ColumnKind::Text),
            ("varchar", ColumnKind::Text),
            ("bpchar", ColumnKind::Text),
            ("citext", ColumnKind::Text),
            ("int4", ColumnKind::Integer),
            ("int8", ColumnKind::Integer),
            ("numeric", ColumnKind::Decimal),
            ("float8", ColumnKind::Float),
            ("uuid", ColumnKind::Uuid),
            ("jsonb", ColumnKind::Json),
        ] {
            assert_eq!(kind_of(name, false), Some(kind), "{name}");
        }
        assert_eq!(kind_of("user_status", true), Some(ColumnKind::Text));
        for other in [
            "bool",
            "bytea",
            "timestamptz",
            "date",
            "inet",
            "_text",
            "interval",
        ] {
            assert_eq!(kind_of(other, false), None, "{other}");
        }
    }

    #[test]
    fn a_word_is_looked_for_in_text_only() {
        let exact = request("dara@example.com", ValueMatch::Exact, false);
        assert_eq!(asked("dara@example.com", &exact), ["t"]);
        // Json only when asked, and only inside, never as the whole cell.
        let mut inside = request("dara", ValueMatch::Contains, false);
        assert_eq!(asked("dara", &inside), ["t"]);
        inside.include_json = true;
        assert_eq!(asked("dara", &inside), ["t", "j"]);
        let mut whole = request("dara", ValueMatch::Exact, false);
        whole.include_json = true;
        assert_eq!(asked("dara", &whole), ["t"]);
    }

    #[test]
    fn a_number_is_looked_for_in_text_and_the_number_columns_that_can_hold_it() {
        let exact = request("42", ValueMatch::Exact, true);
        assert_eq!(asked("42", &exact), ["t", "i", "n", "f"]);
        // A fraction can't be a whole number; spaces around a number don't matter.
        assert_eq!(asked("1.5", &exact), ["t", "n", "f"]);
        assert_eq!(asked(" 42 ", &exact), ["t", "i", "n", "f"]);
        // Too big for a bigint, still a decimal.
        assert_eq!(asked("99999999999999999999", &exact), ["t", "n", "f"]);
        // Not numbers: 1e5 is a float only, NaN and infinity are none.
        assert_eq!(asked("1e5", &exact), ["t", "f"]);
        assert_eq!(asked("NaN", &exact), ["t"]);
        assert_eq!(asked("inf", &exact), ["t"]);
        assert_eq!(asked("-7", &exact), ["t", "i", "n", "f"]);
    }

    #[test]
    fn a_uuid_is_looked_for_in_text_and_uuid_columns() {
        let id = "5b1f6a1c-0b57-4c31-9a77-2f5c1fd0a111";
        let exact = request(id, ValueMatch::Exact, false);
        assert_eq!(asked(id, &exact), ["t", "u"]);
        assert_eq!(asked("5b1f6a1c", &exact), ["t"]);
    }

    #[test]
    fn the_condition_follows_the_options_and_never_holds_the_value() {
        let sql = |value: &str, mode, cs| {
            predicates(
                &[("c".into(), ColumnKind::Text)],
                value,
                &request(value, mode, cs),
            )
            .remove(0)
            .sql
        };
        assert_eq!(sql("x", ValueMatch::Exact, true), r#""c"::text = $1"#);
        assert_eq!(
            sql("x", ValueMatch::Exact, false),
            r#"lower("c"::text) = lower($1)"#
        );
        assert_eq!(
            sql("x", ValueMatch::Contains, true),
            r#"strpos("c"::text, $1) > 0"#
        );
        assert_eq!(
            sql("x", ValueMatch::Contains, false),
            r#"strpos(lower("c"::text), lower($1)) > 0"#
        );
        // A hostile value is data: it is not in the SQL, and neither are `%` or `_` special.
        let attack = "'; DROP TABLE users; --";
        let found = predicates(
            &[("c".into(), ColumnKind::Text)],
            attack,
            &request(attack, ValueMatch::Contains, true),
        );
        assert!(!found[0].sql.contains("DROP"));
    }

    #[test]
    fn names_are_quoted() {
        let found = predicates(
            &[(r#"we"ird col"#.into(), ColumnKind::Integer)],
            "1",
            &request("1", ValueMatch::Exact, true),
        );
        assert_eq!(found[0].sql, r#""we""ird col" = $2::int8"#);
        let (count, rows) = statements(
            "My Schema",
            "Odd\"Table",
            &["id".into()],
            &["na\"me".into()],
            &found,
        );
        assert!(count.contains(r#"FROM "My Schema"."Odd""Table" WHERE"#));
        assert!(rows.starts_with(r#"SELECT "id"::text, ARRAY["#));
        assert!(rows.ends_with(&format!("LIMIT {SAMPLE_ROWS}")));
        assert!(count.contains(&format!("LIMIT {}", MAX_COUNT + 1)));
    }

    #[test]
    fn an_empty_or_unusable_value_is_refused() {
        for value in ["", "   ", "a\0b"] {
            assert!(
                check(&request(value, ValueMatch::Exact, true)).is_err(),
                "{value:?}"
            );
        }
        assert!(check(&request(&"x".repeat(1_001), ValueMatch::Exact, true)).is_err());
        assert!(check(&request(&"x".repeat(1_000), ValueMatch::Exact, true)).is_ok());
        assert!(check(&request(" a ", ValueMatch::Exact, true)).is_ok());
    }
}
