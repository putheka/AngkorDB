//! The tables of a schema and the foreign keys between them, for the ER diagram (ANG-91).

use serde::Serialize;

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
