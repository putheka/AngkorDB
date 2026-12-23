//! Comparing the rows of two tables by primary key (ANG-114).
//!
//! Both tables are read in key order, a page at a time (keyset paging, so a page costs the same
//! at the end of the table as at the start), and merged like a sorted join: a key on one side
//! only is a missing row, a key on both sides is compared by one hash of the chosen columns as
//! text. Only a page of each table is held at a time. The differences kept (the first 1,000)
//! get their values read afterwards, by key.
//!
//! Reading only: each side runs in a read-only `REPEATABLE READ` transaction, so a table that is
//! being written to is still read as of one moment, however long the comparison takes. Which
//! keys can be merged is limited to the types whose order is the same on both sides and can be
//! told apart here: integers, numbers, text (always in `"C"` order), uuids, dates and times,
//! booleans.

use std::cmp::Ordering;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::sync::Mutex as StdMutex;
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};

use tokio_postgres::Client;

use crate::db::alter::check_fragment;
use crate::db::classify::Kind;
use crate::db::diagram::{self, LOCK_TIMEOUT_MS};
use crate::db::rows::quote_ident;
use crate::db::session::Session;
use crate::error::{AppError, AppResult};
use crate::models::data_compare::{
    DataCompareRequest, DataCompareState, DataCompareStatus, Difference, DifferenceKind,
};
use crate::models::diagram::DiagramApplyResult;

const DEFAULT_MAX_ROWS: u32 = 1_000_000;
const DEFAULT_PAGE: u32 = 5_000;
const MIN_PAGE: u32 = 1;
const MAX_PAGE: u32 = 50_000;
const DEFAULT_DIFFERENCES: u32 = 1_000;
const MAX_DIFFERENCES: u32 = 10_000;
/// Keys looked up at once when the values of the differences are read.
const LOOKUP_BATCH: usize = 200;
/// Characters of a cell that are kept.
const CELL_CHARS: i32 = 200;

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

// ---- comparing keys ------------------------------------------------------------------------

/// How the values of a key column are put in order.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyKind {
    Int,
    Numeric,
    /// Ordered as bytes (`COLLATE "C"`): the same on every server, whatever its locale.
    Text,
    /// `date`, `timestamp`, `timestamptz`: their text (ISO, in UTC) sorts as the values do.
    Datetime,
    Uuid,
    Bool,
}

/// The kind of a key column from its type (`format_type` without modifiers), `None` for one that
/// can't be merged.
pub fn key_kind(type_name: &str) -> Option<KeyKind> {
    Some(match type_name {
        "smallint" | "integer" | "bigint" => KeyKind::Int,
        "numeric" => KeyKind::Numeric,
        "text" | "character varying" | "character" | "name" => KeyKind::Text,
        "date" | "timestamp without time zone" | "timestamp with time zone" => KeyKind::Datetime,
        "uuid" => KeyKind::Uuid,
        "boolean" => KeyKind::Bool,
        _ => return None,
    })
}

/// The kind two columns are merged as, or `None` when their orders don't agree.
pub fn common_kind(a: KeyKind, b: KeyKind) -> Option<KeyKind> {
    match (a, b) {
        _ if a == b => Some(a),
        (KeyKind::Int, KeyKind::Numeric) | (KeyKind::Numeric, KeyKind::Int) => {
            Some(KeyKind::Numeric)
        }
        _ => None,
    }
}

/// Compare two numbers written as Postgres prints them (`-12.50`, `0`, `NaN`, `Infinity`).
fn cmp_decimal(a: &str, b: &str) -> Ordering {
    /// (rank, negative, whole digits, fraction digits); rank puts `-Infinity` first, `NaN` last.
    fn parse(text: &str) -> (i8, bool, &str, &str) {
        match text {
            "NaN" => return (3, false, "", ""),
            "Infinity" => return (2, false, "", ""),
            "-Infinity" => return (-2, true, "", ""),
            _ => {}
        }
        let (negative, digits) = match text.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, text.strip_prefix('+').unwrap_or(text)),
        };
        let (whole, fraction) = digits.split_once('.').unwrap_or((digits, ""));
        let whole = whole.trim_start_matches('0');
        let fraction = fraction.trim_end_matches('0');
        // Zero has no sign.
        let zero = whole.is_empty() && fraction.is_empty();
        (if zero { 0 } else { 1 }, negative && !zero, whole, fraction)
    }
    let (ra, na, wa, fa) = parse(a);
    let (rb, nb, wb, fb) = parse(b);
    if ra == 3 || rb == 3 || ra.abs() == 2 || rb.abs() == 2 {
        return ra.cmp(&rb);
    }
    match (na, nb) {
        (true, false) => return Ordering::Less,
        (false, true) => return Ordering::Greater,
        _ => {}
    }
    let magnitude = wa
        .len()
        .cmp(&wb.len())
        .then_with(|| wa.cmp(wb))
        .then_with(|| fa.cmp(fb));
    if na { magnitude.reverse() } else { magnitude }
}

/// Order two values of one key column.
pub fn cmp_key(kind: KeyKind, a: &str, b: &str) -> Ordering {
    match kind {
        KeyKind::Int => match (a.parse::<i128>(), b.parse::<i128>()) {
            (Ok(x), Ok(y)) => x.cmp(&y),
            _ => a.cmp(b),
        },
        KeyKind::Numeric => cmp_decimal(a, b),
        KeyKind::Text | KeyKind::Datetime | KeyKind::Uuid | KeyKind::Bool => a.cmp(b),
    }
}

/// Order two whole keys, column by column.
pub fn cmp_keys(kinds: &[KeyKind], a: &[String], b: &[String]) -> Ordering {
    for ((kind, x), y) in kinds.iter().zip(a).zip(b) {
        let order = cmp_key(*kind, x, y);
        if order != Ordering::Equal {
            return order;
        }
    }
    Ordering::Equal
}

// ---- the job -------------------------------------------------------------------------------

/// A comparison that runs (or ran), shared between the task that does it and whoever asks.
pub struct DataCompareJob {
    status: StdMutex<DataCompareStatus>,
    cancel: AtomicBool,
    source_tab: String,
    target_tab: String,
    target_connection: String,
}

impl DataCompareJob {
    /// The tabs are the dedicated connections each side reads with, so they can be interrupted.
    pub fn new(name: &str, target_connection: String) -> Self {
        Self {
            status: StdMutex::new(DataCompareStatus {
                state: DataCompareState::Running,
                key_columns: Vec::new(),
                columns: Vec::new(),
                source_read: 0,
                target_read: 0,
                only_source: 0,
                only_target: 0,
                changed: 0,
                same: 0,
                differences: Vec::new(),
                more_differences: 0,
                stopped_at: None,
                error: None,
            }),
            cancel: AtomicBool::new(false),
            source_tab: format!("data-compare:{name}:source"),
            target_tab: format!("data-compare:{name}:target"),
            target_connection,
        }
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, DataCompareStatus> {
        self.status.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn snapshot(&self) -> DataCompareStatus {
        self.lock().clone()
    }

    pub fn source_tab(&self) -> &str {
        &self.source_tab
    }

    pub fn target_tab(&self) -> &str {
        &self.target_tab
    }

    pub fn target_connection(&self) -> &str {
        &self.target_connection
    }

    pub fn cancel(&self) {
        self.cancel.store(true, AtomicOrdering::SeqCst);
    }

    pub fn cancelled(&self) -> bool {
        self.cancel.load(AtomicOrdering::SeqCst)
    }

    /// Record how it ended.
    pub fn finish(&self, result: AppResult<()>) {
        let mut status = self.lock();
        match result {
            Ok(()) if self.cancelled() => status.state = DataCompareState::Cancelled,
            Ok(()) => status.state = DataCompareState::Done,
            Err(e) => {
                status.state = DataCompareState::Failed;
                status.error = Some((&e).into());
            }
        }
    }
}

/// The comparisons of this run, running and done.
#[derive(Default)]
pub struct DataCompares {
    jobs: StdMutex<Vec<(String, Arc<DataCompareJob>)>>,
}

impl DataCompares {
    /// How many finished comparisons to remember.
    const KEEP: usize = 10;

    pub fn add(&self, id: String, job: Arc<DataCompareJob>) {
        let mut jobs = self.jobs.lock().unwrap_or_else(|e| e.into_inner());
        jobs.push((id, job));
        while jobs.len() > Self::KEEP {
            match jobs
                .iter()
                .position(|(_, j)| j.snapshot().state != DataCompareState::Running)
            {
                Some(i) => {
                    jobs.remove(i);
                }
                None => break,
            }
        }
    }

    pub fn get(&self, id: &str) -> Option<Arc<DataCompareJob>> {
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .find(|(i, _)| i == id)
            .map(|(_, j)| Arc::clone(j))
    }
}

// ---- reading one side ----------------------------------------------------------------------

/// One table as it is read: its name and the SQL that reads a page of it.
struct Side {
    schema: String,
    table: String,
    /// The key columns with the type each is cast back to for the next page.
    key: Vec<(String, String)>,
    kinds: Vec<KeyKind>,
    columns: Vec<String>,
    filter: String,
}

impl Side {
    /// The key columns as they are ordered by and compared on.
    fn ordering(&self) -> Vec<String> {
        self.key
            .iter()
            .zip(&self.kinds)
            .map(|((name, _), kind)| {
                // Qualified, so it can't be taken for an output column of the same name.
                let col = format!("t.{}", quote_ident(name));
                if *kind == KeyKind::Text {
                    format!("{col} COLLATE \"C\"")
                } else {
                    col
                }
            })
            .collect()
    }

    fn from(&self) -> String {
        format!("{}.{}", quote_ident(&self.schema), quote_ident(&self.table))
    }

    fn filter_sql(&self) -> String {
        if self.filter.trim().is_empty() {
            "true".to_owned()
        } else {
            format!("({})", self.filter)
        }
    }

    /// A page: the keys as text and one hash of the compared columns. With `after`, the rows
    /// after that key.
    fn page_sql(&self, after: bool, limit: u32) -> String {
        let keys = self
            .key
            .iter()
            .enumerate()
            .map(|(i, (name, _))| format!("t.{}::text AS k{i}", quote_ident(name)))
            .collect::<Vec<_>>()
            .join(", ");
        let hash = if self.columns.is_empty() {
            "md5('') AS h".to_owned()
        } else {
            let cells = self
                .columns
                .iter()
                .map(|c| format!("t.{}::text", quote_ident(c)))
                .collect::<Vec<_>>()
                .join(", ");
            format!("md5(ROW({cells})::text) AS h")
        };
        let order = self.ordering();
        let mut condition = self.filter_sql();
        if after {
            let marks = self
                .key
                .iter()
                .enumerate()
                .map(|(i, (_, ty))| format!("${}::text::{ty}", i + 1))
                .collect::<Vec<_>>()
                .join(", ");
            condition = format!("{condition} AND ({}) > ({marks})", order.join(", "));
        }
        format!(
            "SELECT {keys}, {hash} FROM {} t WHERE {condition} ORDER BY {} LIMIT {limit}",
            self.from(),
            order.join(", ")
        )
    }

    /// The values of the compared columns for some keys (text, cut short).
    fn cells_sql(&self) -> String {
        let n = self.key.len();
        let keys = self
            .key
            .iter()
            .map(|(name, _)| format!("t.{}::text", quote_ident(name)))
            .collect::<Vec<_>>()
            .join(", ");
        let cells = self
            .columns
            .iter()
            .map(|c| format!(", left(t.{}::text, {CELL_CHARS})", quote_ident(c)))
            .collect::<String>();
        let arrays = self
            .key
            .iter()
            .enumerate()
            .map(|(i, (_, ty))| format!("${}::text[]::{ty}[]", i + 1))
            .collect::<Vec<_>>()
            .join(", ");
        let names = (0..n)
            .map(|i| format!("k{i}"))
            .collect::<Vec<_>>()
            .join(", ");
        let join = self
            .key
            .iter()
            .enumerate()
            .map(|(i, (name, _))| format!("t.{} = q.k{i}", quote_ident(name)))
            .collect::<Vec<_>>()
            .join(" AND ");
        format!(
            "SELECT {keys}{cells} FROM {} t JOIN unnest({arrays}) AS q({names}) ON {join}",
            self.from()
        )
    }
}

/// A row as merged: its key as text, and the hash of its compared columns.
type Entry = (Vec<String>, String);

type Param<'a> = &'a (dyn tokio_postgres::types::ToSql + Sync);

struct Reader<'a> {
    client: &'a Client,
    side: &'a Side,
    page: u32,
    cap: u32,
    buffer: VecDeque<Entry>,
    last: Option<Vec<String>>,
    /// Everything there is has been read.
    done: bool,
    read: u32,
    /// Stopped at the row cap while the table had more.
    capped: bool,
}

impl<'a> Reader<'a> {
    fn new(client: &'a Client, side: &'a Side, page: u32, cap: u32) -> Self {
        Self {
            client,
            side,
            page,
            cap,
            buffer: VecDeque::new(),
            last: None,
            done: false,
            read: 0,
            capped: false,
        }
    }

    /// The next row, reading another page when the one in hand is used up. `None` at the end of
    /// the table or at the cap (see `capped`).
    async fn peek(&mut self) -> AppResult<Option<Entry>> {
        if self.buffer.is_empty() && !self.done {
            self.fill().await?;
        }
        Ok(self.buffer.front().cloned())
    }

    async fn fill(&mut self) -> AppResult<()> {
        // One row more than the cap allows, to tell "exactly the cap" from "more".
        let room = self.cap - self.read;
        let limit = self.page.min(room.saturating_add(1));
        let sql = self.side.page_sql(self.last.is_some(), limit);
        let params: Vec<Param<'_>> = self.last.iter().flatten().map(|k| k as Param<'_>).collect();
        let rows = self.client.query(&sql, &params).await?;
        let n = self.side.key.len();
        let mut count = u32::try_from(rows.len()).unwrap_or(u32::MAX);
        if rows.len() < usize::try_from(limit).unwrap_or(usize::MAX) {
            self.done = true;
        }
        if count > room {
            count = room;
            self.done = true;
            self.capped = true;
        }
        for row in rows.iter().take(count as usize) {
            let key: Vec<String> = (0..n).map(|i| row.get::<_, String>(i)).collect();
            self.buffer.push_back((key, row.get::<_, String>(n)));
        }
        self.read += count;
        self.last = self.buffer.back().map(|(k, _)| k.clone());
        Ok(())
    }

    fn pop(&mut self) {
        self.buffer.pop_front();
    }
}

// ---- running a comparison ------------------------------------------------------------------

/// The columns of a table and its primary key, as the server has them.
struct Layout {
    /// (name, type as `format_type` writes it)
    columns: Vec<(String, String)>,
    key: Vec<String>,
}

async fn layout(session: &Session, schema: &str, table: &str) -> AppResult<Layout> {
    let client = session.meta().await?;
    let name = format!("{}.{}", quote_ident(schema), quote_ident(table));
    let Some(found) = client
        .query_opt(
            "SELECT c.oid::int8, c.relkind::text FROM pg_class c WHERE c.oid = to_regclass($1)",
            &[&name],
        )
        .await?
    else {
        return Err(invalid(format!("{schema}.{table} doesn't exist.")));
    };
    let (oid, kind): (i64, String) = (found.get(0), found.get(1));
    if kind != "r" && kind != "p" {
        return Err(invalid(format!("{schema}.{table} is not a table.")));
    }
    let columns = client
        .query(
            "SELECT attname::text, format_type(atttypid, NULL)
               FROM pg_attribute
              WHERE attrelid = $1::int8::oid AND attnum > 0 AND NOT attisdropped
              ORDER BY attnum",
            &[&oid],
        )
        .await?
        .iter()
        .map(|r| (r.get(0), r.get(1)))
        .collect();
    let key: Vec<String> = client
        .query(
            "SELECT a.attname::text
               FROM pg_index i
               CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY k(attnum, ord)
               JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
              WHERE i.indrelid = $1::int8::oid AND i.indisprimary
              ORDER BY k.ord",
            &[&oid],
        )
        .await?
        .iter()
        .map(|r| r.get(0))
        .collect();
    Ok(Layout { columns, key })
}

/// What a column type is cast back to when a key is used again.
fn cast_type(type_name: &str) -> String {
    match type_name {
        // `character` alone is `character(1)`: the key would be cut to one character.
        "character" => "bpchar".to_owned(),
        other => other.to_owned(),
    }
}

fn check(request: &DataCompareRequest) -> AppResult<()> {
    if request.key.is_empty() {
        return Err(invalid(
            "Name the primary key columns the rows are matched by.",
        ));
    }
    if request.key.len() > 64 || request.columns.len() > 2_000 {
        return Err(invalid("Too many columns."));
    }
    let all = request.key.iter().chain(&request.columns);
    let mut seen = std::collections::HashSet::new();
    for name in all {
        if name.is_empty() || name.contains('\0') {
            return Err(invalid("A column name is empty or not valid."));
        }
        if !seen.insert(name) {
            return Err(invalid(format!("{name} is listed twice.")));
        }
    }
    if request.filter.chars().count() > 10_000 {
        return Err(invalid("The filter can be at most 10000 characters."));
    }
    if !request.filter.trim().is_empty() {
        check_fragment(&request.filter, "The filter")?;
    }
    Ok(())
}

/// Build one side from the request and what the server says the table is.
fn side(
    schema: &str,
    table: &str,
    request: &DataCompareRequest,
    layout: &Layout,
) -> AppResult<Side> {
    let find = |name: &String| {
        layout
            .columns
            .iter()
            .find(|(n, _)| n == name)
            .ok_or_else(|| invalid(format!("{schema}.{table} has no column {name}.")))
    };
    if layout.key.is_empty() {
        return Err(invalid(format!(
            "{schema}.{table} has no primary key: without one its rows can't be matched."
        )));
    }
    let mut given = request.key.clone();
    let mut actual = layout.key.clone();
    given.sort();
    actual.sort();
    if given != actual {
        return Err(invalid(format!(
            "The primary key of {schema}.{table} is ({}), not ({}).",
            layout.key.join(", "),
            request.key.join(", ")
        )));
    }
    let mut key = Vec::new();
    let mut kinds = Vec::new();
    for name in &request.key {
        let (_, type_name) = find(name)?;
        let Some(kind) = key_kind(type_name) else {
            return Err(invalid(format!(
                "The key column {name} of {schema}.{table} is {type_name}: rows can only be matched on whole numbers, numbers, text, dates and times, uuids and booleans."
            )));
        };
        key.push((name.clone(), cast_type(type_name)));
        kinds.push(kind);
    }
    for name in &request.columns {
        find(name)?;
    }
    Ok(Side {
        schema: schema.to_owned(),
        table: table.to_owned(),
        key,
        kinds,
        columns: request.columns.clone(),
        filter: request.filter.clone(),
    })
}

fn clamp(value: Option<u32>, default: u32, min: u32, max: u32) -> u32 {
    value.unwrap_or(default).clamp(min, max)
}

/// Fix what makes the text of a value the same on both servers.
const SETTINGS: &str = "SET LOCAL TimeZone = 'UTC'; SET LOCAL DateStyle = 'ISO, YMD'; \
SET LOCAL extra_float_digits = 1; SET LOCAL statement_timeout = 600000; \
SET LOCAL lock_timeout = 5000";

async fn begin(client: &Client) -> AppResult<()> {
    client
        .batch_execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await?;
    if let Err(e) = client.batch_execute(SETTINGS).await {
        let _ = client.batch_execute("ROLLBACK").await;
        return Err(e.into());
    }
    Ok(())
}

/// Flush what the merge has counted so far to the job.
struct Counts {
    only_source: u32,
    only_target: u32,
    changed: u32,
    same: u32,
}

/// Compare the tables. Returns when it is done, was cancelled or failed.
pub async fn run(
    source: &Session,
    target: &Session,
    job: &DataCompareJob,
    request: &DataCompareRequest,
) -> AppResult<()> {
    check(request)?;
    let page = clamp(request.page_size, DEFAULT_PAGE, MIN_PAGE, MAX_PAGE);
    let cap = clamp(request.max_rows, DEFAULT_MAX_ROWS, 1, u32::MAX - 1);
    let keep = clamp(
        request.max_differences,
        DEFAULT_DIFFERENCES,
        1,
        MAX_DIFFERENCES,
    ) as usize;

    let source_layout = layout(source, &request.source.schema, &request.source.table).await?;
    let a = side(
        &request.source.schema,
        &request.source.table,
        request,
        &source_layout,
    )?;
    let target_layout = layout(target, &request.target.schema, &request.target.table).await?;
    let b = side(
        &request.target.schema,
        &request.target.table,
        request,
        &target_layout,
    )?;
    // The merge uses one order; both sides must agree on it.
    let mut kinds = Vec::new();
    for (i, (x, y)) in a.kinds.iter().zip(&b.kinds).enumerate() {
        let Some(kind) = common_kind(*x, *y) else {
            return Err(invalid(format!(
                "The key column {} has types whose order differs between the two tables.",
                request.key.get(i).map_or("", String::as_str)
            )));
        };
        kinds.push(kind);
    }
    // The target's key may list the columns in another order: put it in the source's order.
    let b = Side {
        key: request
            .key
            .iter()
            .filter_map(|n| b.key.iter().find(|(k, _)| k == n).cloned())
            .collect(),
        kinds: a.kinds.clone(),
        ..b
    };
    {
        let mut status = job.lock();
        status.key_columns = request.key.clone();
        status.columns = request.columns.clone();
    }

    let source_client = source.tab_client(job.source_tab()).await?;
    let target_client = target.tab_client(job.target_tab()).await?;
    let result = compare(
        &source_client,
        &target_client,
        job,
        &a,
        &b,
        &kinds,
        page,
        cap,
        keep,
    )
    .await;
    let _ = source_client.batch_execute("ROLLBACK").await;
    let _ = target_client.batch_execute("ROLLBACK").await;
    source.close_tab(job.source_tab()).await;
    target.close_tab(job.target_tab()).await;
    result
}

#[allow(clippy::too_many_arguments)]
async fn compare(
    source: &Client,
    target: &Client,
    job: &DataCompareJob,
    a: &Side,
    b: &Side,
    kinds: &[KeyKind],
    page: u32,
    cap: u32,
    keep: usize,
) -> AppResult<()> {
    begin(source).await?;
    begin(target).await?;
    let mut left = Reader::new(source, a, page, cap);
    let mut right = Reader::new(target, b, page, cap);
    let mut counts = Counts {
        only_source: 0,
        only_target: 0,
        changed: 0,
        same: 0,
    };
    let mut kept: Vec<Difference> = Vec::new();
    let mut more = 0u32;
    let mut steps = 0u32;

    let flush =
        |left: &Reader<'_>, right: &Reader<'_>, counts: &Counts, kept: &[Difference], more: u32| {
            let mut status = job.lock();
            status.source_read = left.read;
            status.target_read = right.read;
            status.only_source = counts.only_source;
            status.only_target = counts.only_target;
            status.changed = counts.changed;
            status.same = counts.same;
            status.more_differences = more;
            status.differences = kept.to_vec();
        };

    loop {
        if job.cancelled() {
            return Ok(());
        }
        let l = left.peek().await?;
        let r = right.peek().await?;
        // A side that stopped at the cap says nothing about rows past its last key.
        let order = match (&l, &r) {
            (None, None) => break,
            (None, Some(_)) if left.capped => break,
            (Some(_), None) if right.capped => break,
            (None, Some(_)) => Ordering::Greater,
            (Some(_), None) => Ordering::Less,
            (Some(x), Some(y)) => cmp_keys(kinds, &x.0, &y.0),
        };
        let (kind, key) = match order {
            Ordering::Less => {
                left.pop();
                counts.only_source += 1;
                (Some(DifferenceKind::OnlySource), l.map(|e| e.0))
            }
            Ordering::Greater => {
                right.pop();
                counts.only_target += 1;
                (Some(DifferenceKind::OnlyTarget), r.map(|e| e.0))
            }
            Ordering::Equal => {
                left.pop();
                right.pop();
                match (l, r) {
                    (Some(x), Some(y)) if x.1 != y.1 => {
                        counts.changed += 1;
                        (Some(DifferenceKind::Changed), Some(x.0))
                    }
                    _ => {
                        counts.same += 1;
                        (None, None)
                    }
                }
            }
        };
        if let (Some(kind), Some(key)) = (kind, key) {
            if kept.len() < keep {
                kept.push(Difference {
                    kind,
                    key,
                    source: None,
                    target: None,
                });
            } else {
                more += 1;
            }
        }
        steps += 1;
        if steps.is_multiple_of(500) {
            flush(&left, &right, &counts, &kept, more);
        }
    }
    flush(&left, &right, &counts, &kept, more);
    if left.capped || right.capped {
        job.lock().stopped_at = Some(cap);
    }
    if job.cancelled() {
        return Ok(());
    }

    // The values of the differences that were kept.
    fill_values(
        source,
        a,
        &mut kept,
        |d| matches!(d.kind, DifferenceKind::OnlySource | DifferenceKind::Changed),
        |d, cells| d.source = Some(cells),
        job,
    )
    .await?;
    fill_values(
        target,
        b,
        &mut kept,
        |d| matches!(d.kind, DifferenceKind::OnlyTarget | DifferenceKind::Changed),
        |d, cells| d.target = Some(cells),
        job,
    )
    .await?;
    job.lock().differences = kept;
    Ok(())
}

/// Read the compared columns of the rows some differences are about, by key.
async fn fill_values(
    client: &Client,
    side: &Side,
    kept: &mut [Difference],
    wanted: impl Fn(&Difference) -> bool,
    set: impl Fn(&mut Difference, Vec<Option<String>>),
    job: &DataCompareJob,
) -> AppResult<()> {
    if side.columns.is_empty() {
        for d in kept.iter_mut().filter(|d| wanted(d)) {
            set(d, Vec::new());
        }
        return Ok(());
    }
    let sql = side.cells_sql();
    let n = side.key.len();
    let indexes: Vec<usize> = kept
        .iter()
        .enumerate()
        .filter(|(_, d)| wanted(d))
        .map(|(i, _)| i)
        .collect();
    for chunk in indexes.chunks(LOOKUP_BATCH) {
        if job.cancelled() {
            return Ok(());
        }
        let arrays: Vec<Vec<String>> = (0..n)
            .map(|c| {
                chunk
                    .iter()
                    .filter_map(|&i| kept.get(i).and_then(|d| d.key.get(c).cloned()))
                    .collect()
            })
            .collect();
        let params: Vec<Param<'_>> = arrays.iter().map(|a| a as Param<'_>).collect();
        let rows = client.query(&sql, &params).await?;
        let mut found: HashMap<Vec<String>, Vec<Option<String>>> = HashMap::new();
        for row in &rows {
            let key: Vec<String> = (0..n).map(|i| row.get::<_, String>(i)).collect();
            let cells = (0..side.columns.len())
                .map(|i| row.get::<_, Option<String>>(n + i))
                .collect();
            found.insert(key, cells);
        }
        for &i in chunk {
            if let Some(d) = kept.get_mut(i)
                && let Some(cells) = found.remove(&d.key)
            {
                set(d, cells);
            }
        }
    }
    Ok(())
}

/// Run the statements of a data sync in one transaction (ANG-116): all of them or none. They
/// are what the person saw in the script, but only if each is one `INSERT`, `UPDATE` or `DELETE`:
/// this is not a way to run anything else. A statement the server refuses rolls everything back
/// and is named in the result: the table is as it was.
pub async fn apply_sync(client: &Client, statements: &[String]) -> AppResult<DiagramApplyResult> {
    diagram::apply_checked(client, statements, LOCK_TIMEOUT_MS, |n, found| {
        let row_change = matches!(found.command.as_str(), "INSERT" | "UPDATE" | "DELETE");
        if found.kind != Kind::Write || !row_change || found.unlocks_writes {
            return Err(invalid(format!(
                "Statement {n} ({}) isn't an INSERT, UPDATE or DELETE, so it can't run here.",
                found.command
            )));
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_put_in_order_as_numbers() {
        let order = |a: &str, b: &str| cmp_decimal(a, b);
        assert_eq!(order("2", "10"), Ordering::Less);
        assert_eq!(order("-2", "-10"), Ordering::Greater);
        assert_eq!(order("-1", "1"), Ordering::Less);
        assert_eq!(order("1.50", "1.5"), Ordering::Equal);
        assert_eq!(order("0.0", "-0"), Ordering::Equal);
        assert_eq!(order("0.25", "0.3"), Ordering::Less);
        assert_eq!(order("-0.25", "-0.3"), Ordering::Greater);
        assert_eq!(order("007", "7"), Ordering::Equal);
        assert_eq!(order("NaN", "99999"), Ordering::Greater);
        assert_eq!(order("-Infinity", "-99999"), Ordering::Less);
        assert_eq!(order("Infinity", "99999"), Ordering::Greater);
        assert_eq!(order("NaN", "Infinity"), Ordering::Greater);
    }

    #[test]
    fn keys_are_put_in_order_column_by_column() {
        let kinds = [KeyKind::Int, KeyKind::Text];
        let k = |a: &str, b: &str| vec![a.to_owned(), b.to_owned()];
        assert_eq!(
            cmp_keys(&kinds, &k("2", "a"), &k("10", "a")),
            Ordering::Less
        );
        assert_eq!(
            cmp_keys(&kinds, &k("2", "b"), &k("2", "a")),
            Ordering::Greater
        );
        assert_eq!(
            cmp_keys(&kinds, &k("2", "a"), &k("2", "a")),
            Ordering::Equal
        );
        // Text is by bytes, the way `COLLATE "C"` orders it: capitals before lower case.
        assert_eq!(cmp_key(KeyKind::Text, "Z", "a"), Ordering::Less);
        assert_eq!(cmp_key(KeyKind::Text, "a", "ab"), Ordering::Less);
    }

    #[test]
    fn only_keys_whose_order_agrees_can_be_matched() {
        assert_eq!(key_kind("integer"), Some(KeyKind::Int));
        assert_eq!(key_kind("character varying"), Some(KeyKind::Text));
        assert_eq!(key_kind("double precision"), None);
        assert_eq!(key_kind("jsonb"), None);
        assert_eq!(
            common_kind(KeyKind::Int, KeyKind::Numeric),
            Some(KeyKind::Numeric)
        );
        assert_eq!(common_kind(KeyKind::Int, KeyKind::Text), None);
        assert_eq!(
            common_kind(KeyKind::Uuid, KeyKind::Uuid),
            Some(KeyKind::Uuid)
        );
    }

    #[test]
    fn the_filter_must_be_one_piece_of_sql() {
        let mut request = DataCompareRequest {
            source: crate::models::data_compare::CompareSource {
                schema: "public".into(),
                table: "a".into(),
            },
            target: crate::models::data_compare::CompareTarget {
                connection_id: "c".into(),
                schema: "public".into(),
                table: "b".into(),
            },
            key: vec!["id".into()],
            columns: vec!["name".into()],
            filter: "age > 3".into(),
            max_rows: None,
            page_size: None,
            max_differences: None,
        };
        assert!(check(&request).is_ok());
        request.filter = "1 = 1; DROP TABLE a".into();
        assert!(check(&request).is_err());
        request.filter = "age > 3".into();
        request.columns = vec!["id".into()];
        assert!(
            check(&request).is_err(),
            "a key column can't also be compared"
        );
        request.columns = vec![];
        request.key = vec![];
        assert!(check(&request).is_err());
    }
}
