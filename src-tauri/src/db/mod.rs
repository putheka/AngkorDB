//! PostgreSQL layer (tokio-postgres + deadpool-postgres). Design: ANG-8.
//!
//! - `column_summary` — what is in a column: from the statistics, or by reading it
//! - `config`  — saved connection settings → `tokio_postgres::Config`
//! - `tls`     — rustls connector using macOS system root certificates
//! - `url`     — parse `postgres://` URLs into connection form fields
//! - `definitions` — the SQL behind a function, view, sequence or enum
//! - `diagram` — the tables and foreign keys of a schema, for the ER diagram
//! - `explain` — EXPLAIN / EXPLAIN ANALYZE of one statement, analyzed ones rolled back
//! - `introspect` — databases, schemas, objects, columns and row identity from `pg_catalog`
//! - `alter`  — change the structure of a table: plan the statements, run them
//! - `attempt` — connections being opened: how far they are, and stopping one
//! - `changes` — apply staged edits in one transaction, or show the SQL they would run
//! - `classify` — tell reads from writes, and find statements that unlock a read-only session
//! - `rows`   — page, sort, filter and count the rows of a table
//! - `script` — split SQL text into statements
//! - `objects` — create, rename, truncate and drop a table or view
//! - `overview` — the largest tables, the size and the connections, for the home screen
//! - `probe` — try a connection stage by stage, and explain what stopped it
//! - `query`  — run a script on a tab's own connection
//! - `health` — what Postgres counted about one table: index use, dead rows, last ANALYZE
//! - `structure` — columns, indexes, constraints, triggers and the DDL of one table
//! - `session` — one open connection: metadata pool + dedicated client per query tab

pub mod activity;
pub mod alter;
pub mod attempt;
pub mod backup;
pub mod blame;
pub mod changes;
pub mod classify;
pub mod column_summary;
pub mod config;
pub mod connection_text;
pub mod data_compare;
pub mod definitions;
pub mod diagram;
pub mod estimate;
pub mod explain;
pub mod export;
pub mod export_format;
pub mod fields;
pub mod generator;
pub mod health;
pub mod import;
pub mod import_check;
pub mod import_sniff;
mod import_text;
pub mod introspect;
pub mod local_servers;
pub mod objects;
pub mod overview;
pub mod privileges;
pub mod probe;
pub mod query;
pub mod roles;
pub mod rows;
pub mod script;
pub mod session;
pub mod ssh;
pub mod ssh_config;
pub mod structure;
pub mod tls;
pub mod url;
pub mod value_search;
