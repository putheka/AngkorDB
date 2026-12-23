//! Compare the rows of two tables by primary key: start, watch, stop (ANG-114).

use std::sync::Arc;

use tauri::State;

use crate::db::data_compare::{self, DataCompareJob};
use crate::error::{AppError, AppResult};
use crate::models::data_compare::{DataCompareRequest, DataCompareStatus};
use crate::state::AppState;

/// Start comparing two tables in the background. `connection_id` is the connection of the source
/// table; the target is read through `request.target.connection_id`. Returns the id to ask about
/// it with. Reading only, so it works on read-only connections and never needs an approval.
#[tauri::command]
#[specta::specta]
pub async fn start_data_compare(
    state: State<'_, AppState>,
    connection_id: String,
    request: DataCompareRequest,
) -> AppResult<String> {
    let source = state.session(&connection_id).await?;
    let target = state.session(&request.target.connection_id).await?;
    let id = uuid::Uuid::new_v4().to_string();
    let job = Arc::new(DataCompareJob::new(
        &id,
        request.target.connection_id.clone(),
    ));
    state.data_compares().add(id.clone(), Arc::clone(&job));
    tokio::spawn(async move {
        let result = data_compare::run(&source, &target, &job, &request).await;
        job.finish(result);
    });
    Ok(id)
}

/// How far a comparison is: the rows read, what differs so far, and how it ended.
#[tauri::command]
#[specta::specta]
pub async fn data_compare_status(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<DataCompareStatus> {
    state
        .data_compares()
        .get(&id)
        .map(|job| job.snapshot())
        .ok_or_else(|| AppError::NotFound(format!("data compare {id}")))
}

/// Stop a comparison: the queries in flight are interrupted and no more rows are read.
#[tauri::command]
#[specta::specta]
pub async fn cancel_data_compare(
    state: State<'_, AppState>,
    connection_id: String,
    id: String,
) -> AppResult<bool> {
    let Some(job) = state.data_compares().get(&id) else {
        return Ok(false);
    };
    job.cancel();
    if let Ok(session) = state.session(&connection_id).await {
        let _ = session.cancel_tab(job.source_tab()).await;
    }
    if let Ok(session) = state.session(job.target_connection()).await {
        let _ = session.cancel_tab(job.target_tab()).await;
    }
    Ok(true)
}
