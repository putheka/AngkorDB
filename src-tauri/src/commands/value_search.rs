//! Search a schema for a value: start, watch, stop (ANG-102).

use std::sync::Arc;

use tauri::State;

use crate::db::value_search::{self, ValueSearchJob};
use crate::error::{AppError, AppResult};
use crate::models::value_search::{ValueSearchRequest, ValueSearchStatus};
use crate::state::AppState;

/// Start looking for a value in the background. Returns the id to ask about it with.
/// Reading only, so it works on a read-only connection.
#[tauri::command]
#[specta::specta]
pub async fn start_value_search(
    state: State<'_, AppState>,
    connection_id: String,
    request: ValueSearchRequest,
) -> AppResult<String> {
    let session = state.session(&connection_id).await?;
    let id = uuid::Uuid::new_v4().to_string();
    let job = Arc::new(ValueSearchJob::new(format!("value-search:{id}")));
    state.value_searches().add(id.clone(), Arc::clone(&job));
    tokio::spawn(async move {
        let result = value_search::run(&session, &job, &request).await;
        job.finish(result);
    });
    Ok(id)
}

/// How far a search is: the tables done, what it found so far, and how it ended.
#[tauri::command]
#[specta::specta]
pub async fn value_search_status(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<ValueSearchStatus> {
    state
        .value_searches()
        .get(&id)
        .map(|job| job.snapshot())
        .ok_or_else(|| AppError::NotFound(format!("value search {id}")))
}

/// Stop a search: the query it is running is interrupted, and no further table is read.
#[tauri::command]
#[specta::specta]
pub async fn cancel_value_search(
    state: State<'_, AppState>,
    connection_id: String,
    id: String,
) -> AppResult<bool> {
    let Some(job) = state.value_searches().get(&id) else {
        return Ok(false);
    };
    job.cancel();
    if let Ok(session) = state.session(&connection_id).await {
        // The query in flight; the search has already been told to stop.
        let _ = session.cancel_tab(job.tab()).await;
    }
    Ok(true)
}
