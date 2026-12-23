//! What the test data generator needs to know about a table before it can invent rows for it
//! (ANG-105): its columns, which sets of columns must be unique, the check constraints it can
//! read, the labels of enum columns and the parent rows that foreign keys can point at.

use serde::{Deserialize, Serialize};

use crate::error::AppErrorPayload;
use crate::models::schema::ColumnIdentity;

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PlanColumn {
    /// 1-based position in the table.
    pub position: u16,
    pub name: String,
    /// As Postgres prints it: `numeric(12,2)`, `character varying(100)`, `text[]`.
    pub type_name: String,
    /// The type without length, precision or array: `numeric`, `varchar`, `text`. For a domain,
    /// the type it is built on; for an enum, the enum's own name.
    pub base_type: String,
    /// The column is an array of `base_type`.
    pub is_array: bool,
    pub nullable: bool,
    /// The `DEFAULT` expression; for a generated column the expression it is computed from.
    pub default_value: Option<String>,
    pub identity: Option<ColumnIdentity>,
    /// `GENERATED ALWAYS AS (…)`: the server computes it, so it is never written.
    pub generated: bool,
    /// `varchar(100)` and `char(8)` hold at most this many characters.
    pub max_length: Option<u32>,
    /// `numeric(12,2)` has precision 12 and scale 2. Both `None` for a plain `numeric`.
    pub numeric_precision: Option<u32>,
    pub numeric_scale: Option<u32>,
    /// The labels of an enum column, in their declared order.
    pub enum_labels: Option<Vec<String>>,
}

/// A set of columns whose values must not repeat: the primary key, a unique constraint or a
/// unique index.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct UniqueSet {
    pub name: String,
    pub columns: Vec<String>,
    pub primary: bool,
    /// A unique index with a `WHERE`: it only holds for the rows that match it, which this plan
    /// does not describe. A caller that can't check the condition should treat the set as unique
    /// anyway (generating fewer repeats is always safe).
    pub partial: bool,
}

/// A part of a check that is simple enough to generate values for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CheckRule {
    /// `column >= value` (or `>` when `inclusive` is false).
    Min {
        column: String,
        value: String,
        /// The value is a quoted string (a date, a word), not a number.
        text: bool,
        inclusive: bool,
    },
    /// `column <= value` (or `<`).
    Max {
        column: String,
        value: String,
        text: bool,
        inclusive: bool,
    },
    /// `column IN (…)` (`column = value` is a list of one).
    OneOf {
        column: String,
        values: Vec<String>,
        text: bool,
    },
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PlanCheck {
    pub name: String,
    /// `CHECK ((qty > 0))` as the server prints it.
    pub definition: String,
    pub columns: Vec<String>,
    /// The simple parts of it: bounds and lists of allowed values.
    pub rules: Vec<CheckRule>,
    /// `rules` say all there is to say. When `false`, the check also needs something this plan
    /// can't express (a function, two columns), so a generated row may still be refused by it.
    pub understood: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PlanForeignKey {
    pub name: String,
    pub columns: Vec<String>,
    pub target_schema: String,
    pub target_table: String,
    pub target_columns: Vec<String>,
    /// The key points at the table itself (a parent in the same table).
    pub self_reference: bool,
    /// Existing keys of the target table, one entry per row, one value per column (as text, in
    /// the order of `columns`). At most `MAX_PARENT_KEYS`.
    pub parent_keys: Vec<Vec<String>>,
    /// The target has no rows (a foreign key to it can only be `NULL`).
    pub parents_empty: bool,
    /// The target has more rows than `parent_keys` holds.
    pub more_parents: bool,
    /// Why the target could not be read (no permission, took too long). Then `parent_keys` is
    /// empty and `parents_empty` is false.
    pub problem: Option<String>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GeneratorPlan {
    pub schema: String,
    pub table: String,
    pub columns: Vec<PlanColumn>,
    pub unique_sets: Vec<UniqueSet>,
    pub checks: Vec<PlanCheck>,
    pub foreign_keys: Vec<PlanForeignKey>,
}

// ---- writing the rows (ANG-108) -------------------------------------------------------------

/// Rows to write into a table: values as text for the server to cast, `None` for `NULL`.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GenerateRequest {
    pub schema: String,
    pub table: String,
    /// The columns written, in the order of the values of each row. The others get their
    /// defaults.
    pub columns: Vec<String>,
    pub rows: Vec<Vec<Option<String>>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GenerateState {
    Running,
    Done,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GenerateStatus {
    pub state: GenerateState,
    pub rows_total: u32,
    /// Rows sent so far. They are kept only when the state is `done`; after `failed` and
    /// `cancelled` this is 0, because the transaction was rolled back.
    pub rows_written: u32,
    /// The table written to (`schema.table`).
    pub table: Option<String>,
    /// What stopped the run, if it failed.
    pub error: Option<AppErrorPayload>,
}
