//! Read the rows of a table or view.

use tauri::State;

use crate::db::{column_summary, rows};
use crate::error::AppResult;
use crate::models::column_summary::{ColumnStatistics, ExactSummary};
use crate::models::rows::{Filter, LimitedCount, RowCount, RowPage, RowQuery};
use crate::state::AppState;

/// One page of a table: paging, sorting and filtering happen on the server.
#[tauri::command]
#[specta::specta]
pub async fn fetch_rows(
    state: State<'_, AppState>,
    connection_id: String,
    query: RowQuery,
) -> AppResult<RowPage> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    rows::fetch_rows(&client, &query).await
}

/// What the rows with these keys are called, to show beside a foreign key: `[key, name]` each.
#[tauri::command]
#[specta::specta]
pub async fn linked_names(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    key: String,
    name: String,
    values: Vec<String>,
) -> AppResult<Vec<(String, Option<String>)>> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    rows::linked_names(&client, &schema, &table, &key, &name, &values).await
}

/// How many rows match `filters`, up to `cap` (so a table without an index can't make it slow).
#[tauri::command]
#[specta::specta]
pub async fn count_matching(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    filters: Vec<Filter>,
    cap: u32,
) -> AppResult<LimitedCount> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    rows::count_matching(&client, &schema, &table, &filters, cap).await
}

/// What Postgres knows about a column since the last ANALYZE. The table is not read.
#[tauri::command]
#[specta::specta]
pub async fn column_statistics(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    column: String,
) -> AppResult<ColumnStatistics> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    column_summary::column_statistics(&client, &schema, &table, &column).await
}

/// What is in a column, from every row the filter leaves. It runs on a connection of its own,
/// named `tab_id`: `cancel_query` with that name stops it.
#[tauri::command]
#[specta::specta]
#[allow(clippy::too_many_arguments)]
pub async fn summarize_column(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
    schema: String,
    table: String,
    column: String,
    filters: Vec<Filter>,
    raw_where: Option<String>,
) -> AppResult<ExactSummary> {
    let session = state.session(&connection_id).await?;
    let client = session.tab_client(&tab_id).await?;
    let result = column_summary::summarize(
        &client,
        &schema,
        &table,
        &column,
        &filters,
        raw_where.as_deref(),
        column_summary::EXACT_TIMEOUT_MS,
    )
    .await;
    session.close_tab(&tab_id).await;
    result
}

/// How many rows match. The planner's estimate when there are no filters and `exact` is
/// false (instant); otherwise `count(*)`, which scans the table.
#[tauri::command]
#[specta::specta]
pub async fn count_rows(
    state: State<'_, AppState>,
    connection_id: String,
    schema: String,
    table: String,
    filters: Vec<Filter>,
    raw_where: Option<String>,
    exact: bool,
) -> AppResult<RowCount> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    rows::count_rows(
        &client,
        &schema,
        &table,
        &filters,
        raw_where.as_deref(),
        exact,
    )
    .await
}
