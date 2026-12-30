//! About how much a write would touch, before it runs (ANG-189).

use serde::Serialize;

/// The planner's guess for one table a statement changes.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WriteTarget {
    pub schema: String,
    pub table: String,
    /// `true` for `DELETE`, `false` for `UPDATE`.
    pub deletes: bool,
    /// About how many rows it touches.
    pub rows: f64,
    /// About how many rows the table has, if the server has counted it before.
    pub total: Option<f64>,
}

/// A table by name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CascadeTable {
    pub schema: String,
    pub table: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum EstimateOutcome {
    #[serde(rename_all = "camelCase")]
    Rows {
        targets: Vec<WriteTarget>,
        /// Tables that lose rows with the deleted ones (`ON DELETE CASCADE`), near or far.
        cascades: Vec<CascadeTable>,
    },
    /// It can't be known, and why: a sentence to show.
    Unknown { reason: String },
}

/// What one `UPDATE` or `DELETE` would touch.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WriteEstimate {
    /// Which of the submitted scripts it is in.
    pub script: u32,
    /// Where it starts in that script (UTF-16 units), as `classify_sql` reports it.
    pub start: u32,
    pub outcome: EstimateOutcome,
}
