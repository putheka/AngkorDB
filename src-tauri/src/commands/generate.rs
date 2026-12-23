//! Write generated rows into a table: start, watch, stop (ANG-108).

use std::sync::Arc;

use tauri::State;

use crate::db::generator::{self, GenerateJob};
use crate::error::{AppError, AppResult};
use crate::models::connection::SafeMode;
use crate::models::generator::{GenerateRequest, GenerateStatus};
use crate::state::AppState;

/// Start writing the rows in the background, in batches inside one transaction. Refused on a
/// read-only connection. Returns the id to ask about it with.
#[tauri::command]
#[specta::specta]
pub async fn start_generate(
    state: State<'_, AppState>,
    connection_id: String,
    request: GenerateRequest,
) -> AppResult<String> {
    let session = state.session(&connection_id).await?;
    if session.config().safe_mode == SafeMode::ReadOnly {
        return Err(AppError::Validation(
            "This connection is read-only (safe mode).".into(),
        ));
    }
    let id = uuid::Uuid::new_v4().to_string();
    let rows = u32::try_from(request.rows.len()).unwrap_or(u32::MAX);
    let job = Arc::new(GenerateJob::new(rows));
    state.generates().add(id.clone(), Arc::clone(&job));
    let task_id = id.clone();
    tokio::spawn(async move {
        let result = generator::run(&session, &job, &task_id, &request).await;
        job.finish(result);
    });
    Ok(id)
}

/// How many rows are sent, and how the write ended.
#[tauri::command]
#[specta::specta]
pub async fn generate_status(state: State<'_, AppState>, id: String) -> AppResult<GenerateStatus> {
    state
        .generates()
        .get(&id)
        .map(|job| job.snapshot())
        .ok_or_else(|| AppError::NotFound(format!("generate {id}")))
}

/// Stop before the next batch. Nothing it wrote is kept.
#[tauri::command]
#[specta::specta]
pub async fn cancel_generate(state: State<'_, AppState>, id: String) -> AppResult<bool> {
    Ok(state.generates().get(&id).map(|job| job.cancel()).is_some())
}
