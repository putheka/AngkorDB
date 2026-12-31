//! What is in a column (ANG-177).

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnSummary {
    /// The rows it is about. `None` when an estimate has nothing to go by.
    pub rows: Option<f64>,
    /// How many of them are NULL, from 0 to 1.
    pub null_share: f64,
    /// How many different values there are, NULL not counted. `None` when Postgres can't say.
    pub distinct: Option<f64>,
    pub smallest: Option<String>,
    pub largest: Option<String>,
    /// The most common values, the first one the most. One that is there once is not common.
    pub common: Vec<CommonValue>,
    pub histogram: Option<Histogram>,
}

#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CommonValue {
    pub text: String,
    /// It is longer than `text`, so it can't be filtered by.
    pub cut: bool,
    /// Of all rows, from 0 to 1.
    pub share: f64,
}

/// Bars of the same width, for numbers and dates.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct Histogram {
    pub kind: HistogramKind,
    /// Where the first bar starts and the last one ends. Dates: seconds since 1970.
    pub from: f64,
    pub to: f64,
    /// The share of all rows in each bar, from 0 to 1.
    pub bars: Vec<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistogramKind {
    Number,
    Date,
}

/// What Postgres knows about a column without reading the table.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ColumnStatistics {
    pub summary: Option<ColumnSummary>,
    /// Why there is none.
    pub missing: Option<NoStatistics>,
    /// The last ANALYZE, in milliseconds since 1970, if Postgres remembers it.
    pub analyzed_at: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum NoStatistics {
    NeverAnalyzed,
    /// Postgres keeps none for a view.
    View,
    /// The table was analyzed, but there is nothing about this column, or not for this role.
    Unknown,
}

/// The end of an exact count.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ExactSummary {
    Done { summary: ColumnSummary },
    TimedOut,
    Stopped,
}
