//! Query history and saved queries in a local SQLite file (ANG-33).
//!
//! `history` keeps the last [`MAX_HISTORY`] statements that were run; `saved_queries` keeps what
//! the person saved. Passwords in `CREATE/ALTER ROLE … PASSWORD` statements are never stored.

use std::path::Path;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, params, params_from_iter};

use crate::db::classify::{self, Kind};
use crate::error::{AppError, AppResult};
use crate::models::history::{HistoryEntry, HistoryFilter, SavedQuery, SavedQueryInput};

/// Older entries are deleted as new ones arrive.
pub const MAX_HISTORY: u32 = 10_000;

/// What is stored instead of a statement that contains a password.
pub const HIDDEN: &str = "-- statement not kept: it contains a password";

fn storage(error: rusqlite::Error) -> AppError {
    AppError::Storage(format!("query history: {error}"))
}

pub fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

/// `sql` with `--` and (nested) `/* */` comments replaced by a space. Strings (`'…'`, `E'…'`),
/// quoted names and `$tag$…$tag$` bodies are copied as they are, so a `--` or `/*` inside one
/// is not taken for a comment.
fn without_comments(sql: &str) -> String {
    let chars: Vec<char> = sql.chars().collect();
    let is_word = |c: char| c.is_alphanumeric() || c == '_';
    let mut out = String::with_capacity(sql.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        if c == '-' && next == Some('-') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push(' ');
        } else if c == '/' && next == Some('*') {
            let mut depth = 1;
            i += 2;
            while i < chars.len() && depth > 0 {
                match (chars[i], chars.get(i + 1).copied()) {
                    ('/', Some('*')) => {
                        depth += 1;
                        i += 2;
                    }
                    ('*', Some('/')) => {
                        depth -= 1;
                        i += 2;
                    }
                    _ => i += 1,
                }
            }
            out.push(' ');
        } else if c == '\'' || c == '"' {
            let backslashes = c == '\''
                && i > 0
                && matches!(chars[i - 1], 'e' | 'E')
                && (i < 2 || !is_word(chars[i - 2]));
            out.push(c);
            i += 1;
            while i < chars.len() {
                let d = chars[i];
                out.push(d);
                i += 1;
                if backslashes && d == '\\' {
                    if let Some(&escaped) = chars.get(i) {
                        out.push(escaped);
                        i += 1;
                    }
                } else if d == c {
                    if chars.get(i) == Some(&c) {
                        out.push(c);
                        i += 1;
                    } else {
                        break;
                    }
                }
            }
        } else if c == '$' && (i == 0 || !is_word(chars[i - 1])) {
            // `$tag$ … $tag$`: a tag is a name that doesn't start with a digit, or nothing.
            let mut j = i + 1;
            if chars.get(j).is_some_and(|d| d.is_alphabetic() || *d == '_') {
                while chars.get(j).is_some_and(|d| is_word(*d)) {
                    j += 1;
                }
            }
            if chars.get(j) == Some(&'$') {
                let tag = &chars[i..=j];
                let body = &chars[j + 1..];
                let end = body
                    .windows(tag.len())
                    .position(|window| window == tag)
                    .map_or(chars.len(), |at| j + 1 + at + tag.len());
                out.extend(&chars[i..end]);
                i = end;
            } else {
                out.push(c);
                i += 1;
            }
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// Is `word` in `lower` as a whole word (not part of `passwords` or `reset_password_token`)?
fn has_word(lower: &str, word: &str) -> bool {
    lower.match_indices(word).any(|(at, _)| {
        let before = lower[..at].chars().next_back();
        let after = lower[at + word.len()..].chars().next();
        !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
            && !after.is_some_and(|c| c.is_alphanumeric() || c == '_')
    })
}

/// Does `lower` (lower-case SQL) give a password a value: `PASSWORD 'x'`, `password = 'x'`,
/// `host=h password=x`, `PASSWORD $$x$$`, `PASSWORD U&'x'`? A column called `password` that is
/// only selected, or the string `'password'`, does not.
fn sets_a_password(lower: &str) -> bool {
    for word in ["password", "passwd"] {
        for (at, _) in lower.match_indices(word) {
            let before = lower[..at].chars().next_back();
            let after = &lower[at + word.len()..];
            if before.is_some_and(|c| c.is_alphanumeric() || c == '_') {
                continue;
            }
            if after.starts_with(|c: char| c.is_alphanumeric() || c == '_') {
                continue;
            }
            // The string 'password' on its own.
            if before == Some('\'') && after.starts_with('\'') {
                continue;
            }
            let rest = after.strip_prefix('"').unwrap_or(after).trim_start();
            if rest.starts_with(['=', '\'', '$'])
                || ["e'", "u&'", "n'", "b'", "x'"]
                    .iter()
                    .any(|prefix| rest.starts_with(prefix))
            {
                return true;
            }
        }
    }
    false
}

/// Statements that are about roles, servers and connections: if one mentions a password at all,
/// it is not kept, whatever form the value has (a `format()` string in a `DO` block, an
/// expression, `NULL`, …).
fn is_about_credentials(lower: &str) -> bool {
    let flat = lower.split_whitespace().collect::<Vec<_>>().join(" ");
    let credential_syntax = [
        "create role",
        "alter role",
        "create user",
        "alter user",
        "create group",
        "alter group",
        "user mapping",
        "create server",
        "alter server",
        "subscription",
        "foreign data wrapper",
        "dblink",
    ]
    .iter()
    .any(|phrase| flat.contains(phrase));
    credential_syntax && (has_word(&flat, "password") || has_word(&flat, "passwd"))
}

/// The statement as it may be stored: one that gives a password a value (`CREATE ROLE … PASSWORD`,
/// `CREATE USER MAPPING … OPTIONS (password '…')`, a `CONNECTION 'host=… password=…'` string,
/// `dblink_connect('… password=…')`, inside a `DO` block, …) is replaced. The text is checked as
/// written and with its comments taken out, so a comment can't hide the keyword from the check.
pub fn redact(sql: &str) -> &str {
    let lower = sql.to_ascii_lowercase();
    let bare = without_comments(&lower);
    let secret = [lower.as_str(), bare.as_str()]
        .into_iter()
        .any(|text| sets_a_password(text) || is_about_credentials(text));
    if secret { HIDDEN } else { sql }
}

/// Rows that a statement returned or changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RowCount {
    pub count: u32,
    /// It returned more than were read.
    pub more: bool,
}

fn changes_something(sql: &str) -> bool {
    classify::classify(sql).kind != Kind::Read
}

/// Bring a file of an older version up to date. What it holds is kept.
fn upgrade(db: &mut Connection) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    for (table, name, definition) in [
        ("history", "times", "INTEGER NOT NULL DEFAULT 1"),
        ("history", "row_count", "INTEGER"),
        ("history", "more_rows", "INTEGER NOT NULL DEFAULT 0"),
        // NULL: not known yet. An older version of the app that opens the file leaves it so too.
        ("history", "changes", "INTEGER"),
        ("saved_queries", "description", "TEXT NOT NULL DEFAULT ''"),
        ("saved_queries", "position", "INTEGER NOT NULL DEFAULT 0"),
    ] {
        let known: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
            [table, name],
            |row| row.get(0),
        )?;
        if !known {
            tx.execute_batch(&format!(
                "ALTER TABLE {table} ADD COLUMN {name} {definition}"
            ))?;
        }
    }
    let unknown: Vec<(i64, String)> = tx
        .prepare("SELECT id, sql FROM history WHERE changes IS NULL")?
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    {
        let mut set = tx.prepare("UPDATE history SET changes = ?1 WHERE id = ?2")?;
        for (id, sql) in unknown {
            set.execute(params![changes_something(&sql), id])?;
        }
    }
    tx.commit()
}

const SAVED_COLUMNS: &str = "id, conn_id, name, folder, description, sql, created_at";

/// By name, until something was moved by hand: a position is 0 in a folder that never was sorted.
const SAVED_ORDER: &str = "folder COLLATE NOCASE, folder, position, name COLLATE NOCASE, id";

/// The position of a query that comes into folder `?2`: after the others if they were sorted.
const LAST_IN_FOLDER: &str = "(SELECT CASE WHEN COALESCE(MAX(q.position), 0) = 0 THEN 0
                                           ELSE MAX(q.position) + 1 END
                                 FROM saved_queries q WHERE q.folder = ?2)";

fn saved_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<SavedQuery> {
    Ok(SavedQuery {
        id: row.get(0)?,
        connection_id: row.get(1)?,
        name: row.get(2)?,
        folder: row.get(3)?,
        description: row.get(4)?,
        sql: row.get(5)?,
        created_at: row.get::<_, i64>(6)? as f64,
    })
}

pub struct HistoryStore {
    db: Mutex<Connection>,
}

impl HistoryStore {
    pub fn open(path: &Path) -> AppResult<Self> {
        Self::init(Connection::open(path).map_err(storage)?)
    }

    /// For tests, and the fallback when the file can't be opened.
    pub fn in_memory() -> AppResult<Self> {
        Self::init(Connection::open_in_memory().map_err(storage)?)
    }

    fn init(mut db: Connection) -> AppResult<Self> {
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS history (
               id INTEGER PRIMARY KEY,
               conn_id TEXT NOT NULL,
               sql TEXT NOT NULL,
               ran_at INTEGER NOT NULL,
               duration_ms INTEGER NOT NULL,
               ok INTEGER NOT NULL
             );
             CREATE INDEX IF NOT EXISTS history_by_connection ON history (conn_id, id DESC);
             CREATE TABLE IF NOT EXISTS saved_queries (
               id INTEGER PRIMARY KEY,
               conn_id TEXT,
               name TEXT NOT NULL,
               folder TEXT NOT NULL DEFAULT '',
               sql TEXT NOT NULL,
               created_at INTEGER NOT NULL
             );",
        )
        .map_err(storage)?;
        upgrade(&mut db).map_err(storage)?;
        Ok(Self { db: Mutex::new(db) })
    }

    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, Connection>> {
        self.db.lock().map_err(|_| {
            AppError::Internal("The query history stopped working. Restart AngkorDB.".into())
        })
    }

    /// Remember a statement that ran. Running the same one again right after only updates the
    /// last entry, so a query re-run twenty times is one line, not twenty. Not when it went
    /// another way, or on another day: "what did I change on Tuesday" needs its own answer.
    pub fn add(
        &self,
        connection_id: &str,
        sql: &str,
        ran_at: f64,
        duration_ms: u32,
        ok: bool,
        rows: Option<RowCount>,
    ) -> AppResult<()> {
        // Looked at before a password is taken out: `ALTER ROLE … PASSWORD` is a change.
        let changes = changes_something(sql);
        let sql = redact(sql.trim());
        let (count, more) = (rows.map(|r| r.count), rows.is_some_and(|r| r.more));
        if sql.is_empty() {
            return Ok(());
        }
        let mut db = self.lock()?;
        let tx = db.transaction().map_err(storage)?;
        let last: Option<(i64, String, bool)> = tx
            .query_row(
                "SELECT id, sql, ok = ?2 AND date(ran_at / 1000, 'unixepoch', 'localtime')
                                          = date(?3 / 1000, 'unixepoch', 'localtime')
                   FROM history WHERE conn_id = ?1 ORDER BY id DESC LIMIT 1",
                params![connection_id, ok, ran_at as i64],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .ok();
        match last {
            // Two hidden statements look the same, and need not have been.
            Some((id, previous, true)) if previous == sql && sql != HIDDEN => {
                tx.execute(
                    "UPDATE history SET ran_at = ?1, duration_ms = ?2, row_count = ?3,
                            more_rows = ?4, times = times + 1
                      WHERE id = ?5",
                    params![ran_at as i64, duration_ms, count, more, id],
                )
                .map_err(storage)?;
            }
            _ => {
                tx.execute(
                    "INSERT INTO history (conn_id, sql, ran_at, duration_ms, ok, row_count,
                                          more_rows, changes)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![
                        connection_id,
                        sql,
                        ran_at as i64,
                        duration_ms,
                        ok,
                        count,
                        more,
                        changes
                    ],
                )
                .map_err(storage)?;
                tx.execute(
                    "DELETE FROM history WHERE id <=
                       (SELECT id FROM history ORDER BY id DESC LIMIT 1 OFFSET ?1)",
                    [MAX_HISTORY],
                )
                .map_err(storage)?;
            }
        }
        tx.commit().map_err(storage)
    }

    /// Newest first. Every word of `query` must appear in the statement (any case).
    pub fn search(
        &self,
        query: &str,
        connection_id: Option<&str>,
        filter: HistoryFilter,
        limit: u32,
        offset: u32,
    ) -> AppResult<Vec<HistoryEntry>> {
        let mut clauses: Vec<String> = Vec::new();
        let mut values: Vec<String> = Vec::new();
        if let Some(id) = connection_id {
            clauses.push("conn_id = ?".into());
            values.push(id.to_owned());
        }
        match filter {
            HistoryFilter::Everything => {}
            HistoryFilter::Changes => clauses.push("changes AND ok".into()),
            HistoryFilter::Failed => clauses.push("NOT ok".into()),
        }
        for word in query.split_whitespace().take(8) {
            clauses.push("sql LIKE ? ESCAPE '\\'".into());
            let escaped = word
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_");
            values.push(format!("%{escaped}%"));
        }
        let conditions = if clauses.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", clauses.join(" AND "))
        };
        let sql = format!(
            "SELECT id, conn_id, sql, ran_at, duration_ms, ok, times, row_count, more_rows,
                    coalesce(changes, 0)
               FROM history {conditions}
              ORDER BY ran_at DESC, id DESC LIMIT {} OFFSET {}",
            limit.clamp(1, 1000),
            offset
        );
        let db = self.lock()?;
        let mut statement = db.prepare(&sql).map_err(storage)?;
        let rows = statement
            .query_map(params_from_iter(values), |row| {
                Ok(HistoryEntry {
                    id: row.get(0)?,
                    connection_id: row.get(1)?,
                    sql: row.get(2)?,
                    ran_at: row.get::<_, i64>(3)? as f64,
                    duration_ms: row.get(4)?,
                    ok: row.get(5)?,
                    times: row.get(6)?,
                    rows: row.get(7)?,
                    more_rows: row.get(8)?,
                    changes: row.get(9)?,
                })
            })
            .map_err(storage)?;
        rows.collect::<Result<_, _>>().map_err(storage)
    }

    pub fn delete(&self, id: u32) -> AppResult<()> {
        self.lock()?
            .execute("DELETE FROM history WHERE id = ?1", [id])
            .map_err(storage)?;
        Ok(())
    }

    /// Forget one connection's history, or everything.
    pub fn clear(&self, connection_id: Option<&str>) -> AppResult<()> {
        let db = self.lock()?;
        match connection_id {
            Some(id) => db.execute("DELETE FROM history WHERE conn_id = ?1", [id]),
            None => db.execute("DELETE FROM history", []),
        }
        .map_err(storage)?;
        Ok(())
    }

    /// Saved queries for a connection (and those for every connection), by folder then name.
    pub fn saved(&self, connection_id: Option<&str>) -> AppResult<Vec<SavedQuery>> {
        let db = self.lock()?;
        let mut statement = db
            .prepare(&format!(
                "SELECT {SAVED_COLUMNS} FROM saved_queries
                  WHERE conn_id IS NULL OR conn_id = ?1 OR ?1 IS NULL
                  ORDER BY {SAVED_ORDER}"
            ))
            .map_err(storage)?;
        let rows = statement
            .query_map([connection_id], saved_row)
            .map_err(storage)?;
        rows.collect::<Result<_, _>>().map_err(storage)
    }

    /// Save a new query, or change one that exists (name, folder, text).
    pub fn save(&self, input: &SavedQueryInput) -> AppResult<SavedQuery> {
        let name = input.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("Give the query a name.".into()));
        }
        if input.sql.trim().is_empty() {
            return Err(AppError::Validation("There is no SQL to save.".into()));
        }
        let folder = input.folder.trim();
        let description = input.description.trim();
        let db = self.lock()?;
        let id = match input.id {
            Some(id) => {
                let changed = db
                    .execute(
                        &format!(
                            "UPDATE saved_queries
                                SET name = ?1, sql = ?3, conn_id = ?4, description = ?6,
                                    position = CASE WHEN folder = ?2 THEN position
                                                    ELSE {LAST_IN_FOLDER} END,
                                    folder = ?2
                              WHERE id = ?5"
                        ),
                        params![
                            name,
                            folder,
                            input.sql,
                            input.connection_id,
                            id,
                            description
                        ],
                    )
                    .map_err(storage)?;
                if changed == 0 {
                    return Err(AppError::NotFound(format!("saved query {id}")));
                }
                i64::from(id)
            }
            None => {
                db.execute(
                    &format!(
                        "INSERT INTO saved_queries
                           (conn_id, folder, name, sql, created_at, description, position)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, {LAST_IN_FOLDER})"
                    ),
                    params![
                        input.connection_id,
                        folder,
                        name,
                        input.sql,
                        now_ms() as i64,
                        description
                    ],
                )
                .map_err(storage)?;
                db.last_insert_rowid()
            }
        };
        db.query_row(
            &format!("SELECT {SAVED_COLUMNS} FROM saved_queries WHERE id = ?1"),
            [id],
            saved_row,
        )
        .map_err(storage)
    }

    /// Put a saved query into `folder`, before another one that is there; at its end for `None`.
    pub fn move_saved(&self, id: u32, folder: &str, before: Option<u32>) -> AppResult<()> {
        let folder = folder.trim();
        let mut db = self.lock()?;
        let tx = db.transaction().map_err(storage)?;
        // All of them, also those of connections that aren't open: they keep their places.
        let mut order: Vec<u32> = tx
            .prepare(&format!(
                "SELECT id FROM saved_queries WHERE folder = ?1 AND id <> ?2 ORDER BY {SAVED_ORDER}"
            ))
            .and_then(|mut s| {
                s.query_map(params![folder, id], |row| row.get(0))?
                    .collect()
            })
            .map_err(storage)?;
        let at = match before {
            Some(other) => order
                .iter()
                .position(|q| *q == other)
                .ok_or_else(|| AppError::NotFound(format!("saved query {other} in that folder")))?,
            None => order.len(),
        };
        order.insert(at, id);
        for (position, query) in (1_i64..).zip(&order) {
            let changed = tx
                .execute(
                    "UPDATE saved_queries SET folder = ?1, position = ?2 WHERE id = ?3",
                    params![folder, position, query],
                )
                .map_err(storage)?;
            if changed == 0 {
                return Err(AppError::NotFound(format!("saved query {query}")));
            }
        }
        tx.commit().map_err(storage)
    }

    pub fn delete_saved(&self, id: u32) -> AppResult<()> {
        self.lock()?
            .execute("DELETE FROM saved_queries WHERE id = ?1", [id])
            .map_err(storage)?;
        Ok(())
    }
}
