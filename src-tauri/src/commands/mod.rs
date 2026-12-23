//! Tauri command handlers, grouped by feature (connections, schema, rows, query, ...).

pub mod activity;
pub mod alter;
pub mod app;
pub mod backup;
pub mod changes;
pub mod connection_files;
pub mod connections;
pub mod data_compare;
pub mod diagram_file;
pub mod export;
pub mod generate;
pub mod history;
pub mod import;
pub mod notebook_file;
pub mod objects;
pub mod privileges;
pub mod query;
pub mod roles;
pub mod rows;
pub mod safety;
pub mod schema;
pub mod value_search;
pub mod workspace;
