//! Compare the rows of two tables by primary key: start, watch, stop (ANG-114).

use std::fs;
use std::path::Path;
use std::sync::Arc;

use tauri::State;

use crate::db::data_compare::{self, DataCompareJob};
use crate::error::{AppError, AppResult};
use crate::models::connection::SafeMode;
use crate::models::data_compare::{DataCompareRequest, DataCompareStatus};
use crate::models::diagram::DiagramApplyResult;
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

/// Run the statements of a data sync on one connection in one transaction: all of them or none.
/// Only `INSERT`, `UPDATE` and `DELETE`, one statement each. Refused on a read-only connection;
/// if one statement fails everything is rolled back and the result names it. The statements are
/// the ones the sync script showed: nothing is added.
#[tauri::command]
#[specta::specta]
pub async fn apply_data_sync(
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
    data_compare::apply_sync(&client, &statements).await
}

/// What a data sync script starts with: the only text `save_sync_script` writes.
const SCRIPT_START: &str = "-- AngkorDB data sync";
const MAX_SCRIPT_BYTES: usize = 64 * 1024 * 1024;

/// Write a data sync script to the `.sql` file the person chose. Only text that is a sync script
/// is written, and only to a `.sql` file: the page can't use this to write anything else
/// anywhere.
#[tauri::command]
#[specta::specta]
pub async fn save_sync_script(path: String, script: String) -> AppResult<()> {
    let invalid = |message: String| AppError::Validation(message);
    let path = Path::new(&path);
    if !path.is_absolute() {
        return Err(invalid("Choose where to save the file.".into()));
    }
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("sql"))
    {
        return Err(invalid("The file must end in .sql.".into()));
    }
    if !path.parent().is_some_and(Path::is_dir) {
        return Err(invalid(format!(
            "The folder of {} does not exist.",
            path.display()
        )));
    }
    if !script.starts_with(SCRIPT_START) || script.len() > MAX_SCRIPT_BYTES {
        return Err(invalid("That is not a data sync script.".into()));
    }
    // Written next to its name first, so a file that was there is not half-replaced.
    let part = path.with_extension("sql.part");
    fs::write(&part, script)
        .and_then(|()| fs::rename(&part, path))
        .map_err(|e| {
            let _ = fs::remove_file(&part);
            invalid(format!("Can't write {}: {e}.", path.display()))
        })
}
