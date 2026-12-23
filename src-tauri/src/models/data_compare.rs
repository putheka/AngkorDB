//! Comparing the rows of two tables by primary key: what to compare and what differs (ANG-114).

use serde::{Deserialize, Serialize};

use crate::error::AppErrorPayload;

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompareSource {
    pub schema: String,
    pub table: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CompareTarget {
    /// The connection the target table is read through (can be the source's own).
    pub connection_id: String,
    pub schema: String,
    pub table: String,
}

#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataCompareRequest {
    pub source: CompareSource,
    pub target: CompareTarget,
    /// The primary key columns the rows are matched by.
    pub key: Vec<String>,
    /// The other columns whose values are compared (as text). May be empty: then only the
    /// presence of a row is compared.
    pub columns: Vec<String>,
    /// One `WHERE` condition for both tables; empty for none.
    pub filter: String,
    /// Rows read from each table at most (1,000,000 when not given).
    pub max_rows: Option<u32>,
    /// Rows per page (5,000 when not given).
    pub page_size: Option<u32>,
    /// Differences kept with their values (1,000 when not given); the rest are only counted.
    pub max_differences: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DataCompareState {
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DifferenceKind {
    /// The row is in the source and not in the target.
    OnlySource,
    /// The row is in the target and not in the source.
    OnlyTarget,
    /// The row is in both and a compared column differs.
    Changed,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Difference {
    pub kind: DifferenceKind,
    /// The key values, in the order of `DataCompareStatus::key_columns`.
    pub key: Vec<String>,
    /// The compared columns of the source row, in the order of `DataCompareStatus::columns`;
    /// each cut at 200 characters. `None` when the source has no such row, or the values are not
    /// read yet.
    pub source: Option<Vec<Option<String>>>,
    pub target: Option<Vec<Option<String>>>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DataCompareStatus {
    pub state: DataCompareState,
    pub key_columns: Vec<String>,
    pub columns: Vec<String>,
    /// Rows read from each table so far.
    pub source_read: u32,
    pub target_read: u32,
    pub only_source: u32,
    pub only_target: u32,
    pub changed: u32,
    pub same: u32,
    /// The first differences, with their values once the comparison has finished.
    pub differences: Vec<Difference>,
    /// Differences beyond those kept in `differences`.
    pub more_differences: u32,
    /// It stopped at this many rows per table, so the rest of the tables is not compared.
    pub stopped_at: Option<u32>,
    pub error: Option<AppErrorPayload>,
}
