//! Searching a schema for a value: what to look for, and what was found where (ANG-102).

use serde::{Deserialize, Serialize};

use crate::error::AppErrorPayload;

/// How the value is compared with a text column. Numbers and uuids are always compared whole.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ValueMatch {
    /// The whole cell is the value.
    Exact,
    /// The value is somewhere inside the cell.
    Contains,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ValueSearchRequest {
    pub schema: String,
    pub value: String,
    pub mode: ValueMatch,
    pub case_sensitive: bool,
    /// Also look inside `json` and `jsonb` columns (as text, so only with `Contains`).
    pub include_json: bool,
    /// Only these tables. All the tables of the schema when empty.
    pub tables: Vec<String>,
    /// How long one table may take, in milliseconds. 5 seconds when not given.
    pub table_timeout_ms: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ValueSearchState {
    Running,
    Done,
    Failed,
    Cancelled,
}

/// A column that holds the value, and in how many rows (up to the cap).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnMatch {
    pub column: String,
    pub rows: u32,
}

/// The value in one cell of a row that was found.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CellMatch {
    pub column: String,
    /// The cell as text, cut at 200 characters.
    pub value: String,
}

/// One row that holds the value.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RowMatch {
    /// The primary key of the row, in the order of `TableMatch::key_columns`.
    pub key: Vec<Option<String>>,
    pub cells: Vec<CellMatch>,
    /// A few other fields of it, to know the row by. The ones that name it come first.
    pub about: Vec<CellMatch>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableMatch {
    pub schema: String,
    pub table: String,
    /// The primary key columns; empty when the table has none.
    pub key_columns: Vec<String>,
    pub columns: Vec<ColumnMatch>,
    /// Rows that hold the value, counted up to `MAX_COUNT`.
    pub rows: u32,
    /// There are more than `MAX_COUNT` of them.
    pub more: bool,
    /// The first few of them.
    pub sample: Vec<RowMatch>,
}

/// A table that could not be searched, and why. The search goes on without it.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TableProblem {
    pub schema: String,
    pub table: String,
    /// It ran past the time one table is given.
    pub timed_out: bool,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SkippedTable {
    pub table: String,
    pub reason: SkipReason,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SkipReason {
    /// None of its columns could hold this value.
    NoColumn,
    /// The role may not read it.
    NotAllowed,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ValueSearchStatus {
    pub state: ValueSearchState,
    /// Tables searched so far, and how many there are to search.
    pub tables_done: u32,
    pub tables_total: u32,
    /// The table being searched.
    pub current: Option<String>,
    /// Tables that are not looked into at all.
    pub skipped: Vec<SkippedTable>,
    pub matches: Vec<TableMatch>,
    pub problems: Vec<TableProblem>,
    pub error: Option<AppErrorPayload>,
}
