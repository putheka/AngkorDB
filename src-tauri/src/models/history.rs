//! Query history and saved queries (ANG-33).

use serde::{Deserialize, Serialize};

/// A statement that was run, newest first in listings.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: u32,
    pub connection_id: String,
    pub sql: String,
    /// Unix time in milliseconds; of the last time, when it ran more than once in a row.
    pub ran_at: f64,
    pub duration_ms: u32,
    /// The statement succeeded.
    pub ok: bool,
    /// How often it ran in a row, on the same day and with the same result.
    pub times: u32,
    /// Rows it returned or changed. `None`: it is not about rows, or an older version ran it.
    pub rows: Option<u32>,
    /// It returned more rows than were read.
    pub more_rows: bool,
    /// It changes data or the structure.
    pub changes: bool,
}

/// Which statements to list.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HistoryFilter {
    Everything,
    /// Those that changed something: it can change data or the structure, and it succeeded.
    Changes,
    Failed,
}

/// A query the person kept, with a name and an optional folder.
#[derive(Debug, Clone, PartialEq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub id: u32,
    /// `None`: usable on every connection.
    pub connection_id: Option<String>,
    pub name: String,
    /// `""` for none.
    pub folder: String,
    /// What it is for. `""` for none.
    pub description: String,
    pub sql: String,
    pub created_at: f64,
}

/// What the form sends to save (a new query without an `id`, or changes to one with).
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SavedQueryInput {
    pub id: Option<u32>,
    pub connection_id: Option<String>,
    pub name: String,
    pub folder: String,
    pub description: String,
    pub sql: String,
}
