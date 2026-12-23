//! The tables of a schema and the foreign keys between them, for the ER diagram (ANG-91).

use serde::Serialize;

use crate::error::AppErrorPayload;

use crate::models::schema::ObjectKind;

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SchemaDiagram {
    pub schema: String,
    /// The tables, views and materialized views of the schema, by name. Partitions are left
    /// out: their parent stands for them.
    pub tables: Vec<DiagramTable>,
    /// Every foreign key from a table of the schema, and every one from another schema that
    /// points into it. Either end can be in another schema; the UI shows that table as a stub.
    pub foreign_keys: Vec<DiagramForeignKey>,
    /// The schema has more tables than are listed.
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagramTable {
    pub name: String,
    pub kind: ObjectKind,
    pub columns: Vec<DiagramColumn>,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagramColumn {
    pub name: String,
    /// As Postgres prints it: `numeric(20,6)`.
    pub type_name: String,
    pub nullable: bool,
    /// Part of the table's primary key.
    pub primary_key: bool,
    /// Alone, this column is unique: it is the whole of a primary key or of a unique constraint
    /// (not partial, not deferrable), so a foreign key can point at it.
    pub unique: bool,
}

/// `schema.table (columns) → target_schema.target_table (target_columns)`. The two column
/// lists are in constraint order: `columns[i]` references `target_columns[i]`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagramForeignKey {
    pub name: String,
    pub schema: String,
    pub table: String,
    pub columns: Vec<String>,
    pub target_schema: String,
    pub target_table: String,
    pub target_columns: Vec<String>,
}

/// The statement that stopped an applied diagram change list.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagramApplyFailure {
    /// Which statement, counting from 0.
    pub index: u32,
    pub sql: String,
    pub error: AppErrorPayload,
}

/// What came of running the statements of a diagram change list.
#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiagramApplyResult {
    /// How many statements ran and were saved: all of them, or none.
    pub statements: u32,
    /// Set when a statement failed: the transaction was rolled back, nothing was changed.
    pub failed: Option<DiagramApplyFailure>,
}
