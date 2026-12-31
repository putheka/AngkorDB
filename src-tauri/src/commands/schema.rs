//! Browse the structure of the open database: databases, schemas, objects, columns.

use tauri::State;

use crate::db::{diagram, generator, health, introspect, overview, structure};
use crate::error::{AppError, AppResult};
use crate::models::connection::{ConnectionInfo, SafeMode};
use crate::models::diagram::{DiagramApplyResult, SchemaDiagram};
use crate::models::generator::GeneratorPlan;
use crate::models::schema::{
    CompletionSchema, DatabaseHealth, DatabaseInfo, DatabaseTables, DbObject, IncomingForeignKey,
    SchemaInfo, TableDescription,
};
use crate::models::structure::{TableHealth, TableStructure};
use crate::state::AppState;

#[tauri::command]
#[specta::specta]
pub async fn list_databases(
    state: State<'_, AppState>,
    connection_id: String,
) -> AppResult<Vec<DatabaseInfo>> {
    let session = state.session(&connection_id).await?;
    introspect::list_databases(&*session.meta().await?).await
}

/// How many tables the open database has, and the `limit` largest ones.
#[tauri::command]
#[specta::specta]
pub async fn database_tables(
    state: State<'_, AppState>,
    connection_id: String,
    limit: u32,
) -> AppResult<DatabaseTables> {
    let session = state.session(&connection_id).await?;
    overview::tables(&*session.meta().await?, limit.min(50)).await
}

/// The size of the open database and how many connections it has.
#[tauri::command]
#[specta::specta]
pub async fn database_health(
    state: State<'_, AppState>,
    connection_id: String,
) -> AppResult<DatabaseHealth> {
    let session = state.session(&connection_id).await?;
    overview::health(&mut *session.meta().await?).await
}

/// Switch the open connection to another database on the same server. Returns the new
/// session's info. If it fails, the current database stays open.
#[tauri::command]
#[specta::specta]
pub async fn switch_database(
    state: State<'_, AppState>,
    connection_id: String,
    database: String,
) -> AppResult<ConnectionInfo> {
    let current = state.session(&connection_id).await?;
    let next = current.switch_database(&database).await?;
    let info = next.info().clone();
    state.insert_session(next).await;
    Ok(info)
}

/// Schemas, `public` first. System schemas only with `include_system`.
#[tauri::command]
#[specta::specta]
pub async fn list_schemas(
    state: State<'_, AppState>,
    connection_id: String,
    include_system: bool,
) -> AppResult<Vec<SchemaInfo>> {
    let session = state.session(&connection_id).await?;
    introspect::list_schemas(&*session.meta().await?, include_system).await
}

/// Tables, views, materialized views, functions, sequences and enum types of one schema.
#[tauri::command]
#[specta::specta]
pub async fn list_objects(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> AppResult<Vec<DbObject>> {
    let session = state.session(&connection_id).await?;
    introspect::list_objects(&*session.meta().await?, &schema).await
}

/// Columns, keys and how rows are identified for a table, view or materialized view.
#[tauri::command]
#[specta::specta]
pub async fn describe_table(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> AppResult<TableDescription> {
    let session = state.session(&connection_id).await?;
    introspect::describe_table(&*session.meta().await?, &schema, &table).await
}

/// Columns, indexes, constraints, triggers, size and DDL of a table or view (ANG-36).
#[tauri::command]
#[specta::specta]
pub async fn table_structure(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> AppResult<TableStructure> {
    let session = state.session(&connection_id).await?;
    structure::table_structure(&*session.meta().await?, &schema, &table).await
}

/// What Postgres counted about a table: index use, dead rows, last vacuum and ANALYZE (ANG-212).
#[tauri::command]
#[specta::specta]
pub async fn table_health(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> AppResult<TableHealth> {
    let session = state.session(&connection_id).await?;
    health::table_health(&*session.meta().await?, &schema, &table).await
}

/// What the test data generator needs to know about a table: columns, unique sets, checks, enum
/// labels and existing parent keys of its foreign keys (ANG-105). Reading only.
#[tauri::command]
#[specta::specta]
pub async fn generator_plan(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> AppResult<GeneratorPlan> {
    let session = state.session(&connection_id).await?;
    generator::generator_plan(&*session.meta().await?, &schema, &table).await
}

/// Everything the SQL editor completes names from, in one round trip (ANG-30).
#[tauri::command]
#[specta::specta]
pub async fn completion_schema(
    state: State<'_, AppState>,
    connection_id: String,
) -> AppResult<CompletionSchema> {
    let session = state.session(&connection_id).await?;
    introspect::completion_schema(&*session.meta().await?).await
}

/// The tables of a schema and the foreign keys between them, for the ER diagram (ANG-91).
#[tauri::command]
#[specta::specta]
pub async fn schema_diagram(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
) -> AppResult<SchemaDiagram> {
    let session = state.session(&connection_id).await?;
    diagram::schema_diagram(&*session.meta().await?, &schema).await
}

/// Run the statements of the ER diagram's pending changes in one transaction (ANG-112).
/// Refused on a read-only connection; if one statement fails everything is rolled back and the
/// result names it. The statements are the ones the diagram showed: nothing is added.
#[tauri::command]
#[specta::specta]
pub async fn apply_diagram_changes(
    state: State<'_, AppState>,
    connection_id: String,
    statements: Vec<String>,
) -> AppResult<DiagramApplyResult> {
    let session = state.session(&connection_id).await?;
    if session.config().safe_mode == SafeMode::ReadOnly {
        return Err(AppError::Validation(
            "This connection is read-only (safe mode).".into(),
        ));
    }
    let client = session.meta().await?;
    diagram::apply_script(&client, &statements, diagram::LOCK_TIMEOUT_MS).await
}

/// The foreign keys of other tables that point at this one ("referenced by").
#[tauri::command]
#[specta::specta]
pub async fn list_incoming_foreign_keys(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
) -> AppResult<Vec<IncomingForeignKey>> {
    let session = state.session(&connection_id).await?;
    introspect::incoming_foreign_keys(&*session.meta().await?, &schema, &table).await
}

/// Labels of an enum type, in order. Empty for a type that isn't an enum.
#[tauri::command]
#[specta::specta]
pub async fn list_enum_values(
    state: State<'_, AppState>,
    connection_id: String,
    type_oid: u32,
) -> AppResult<Vec<String>> {
    let session = state.session(&connection_id).await?;
    introspect::enum_values(&*session.meta().await?, type_oid).await
}
