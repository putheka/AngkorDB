//! Fill-in fields of a query: `:user_id` in the SQL (ANG-203).

use serde::{Deserialize, Serialize};

/// What the person filled in. `None` is NULL.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FieldValue {
    pub name: String,
    pub value: Option<String>,
}

/// A field that a text asks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct QueryField {
    pub name: String,
    /// Where each `:name` starts in the text, in UTF-16 units.
    pub uses: Vec<u32>,
    /// `None`: Postgres can't say (the SQL is not finished, or a table is not there).
    pub field_type: Option<FieldType>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct FieldType {
    /// Of a domain: the type under it.
    pub type_oid: u32,
    /// As Postgres prints it: `integer`, `timestamp with time zone`.
    pub type_name: String,
    /// The values of an enum, in their order.
    pub choices: Vec<String>,
}
