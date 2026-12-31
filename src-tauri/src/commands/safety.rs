//! Safe modes: what a script would do, and proof that the person means it (ANG-25).

use tauri::State;

use crate::auth;
use crate::db::classify::{self, Kind};
use crate::db::{estimate, script};
use crate::error::AppResult;
use crate::models::estimate::WriteEstimate;
use crate::models::fields::FieldValue;
use crate::models::query::{StatementClass, StatementKind, TextRange};
use crate::state::AppState;

/// What each statement of `sql` does, so the UI can ask before running the ones that change
/// something. Needs no connection.
#[tauri::command]
#[specta::specta]
pub fn classify_sql(sql: String) -> Vec<StatementClass> {
    script::split(&sql)
        .into_iter()
        .map(|statement| {
            let found = classify::classify(&sql[statement.start..statement.end]);
            StatementClass {
                range: TextRange {
                    start: statement.utf16_start,
                    end: statement.utf16_end,
                },
                kind: match found.kind {
                    Kind::Read => StatementKind::Read,
                    Kind::Write => StatementKind::Write,
                    Kind::Schema => StatementKind::Schema,
                },
                command: found.command,
                unlocks_writes: found.unlocks_writes,
                missing_where: found.missing_where,
            }
        })
        .collect()
}

/// About how many rows each `UPDATE` and `DELETE` of `scripts` would touch if they ran one after
/// another on the tab's connection. Nothing is run. Answers within about a second, with "can't
/// tell" for what it had no time for.
#[tauri::command]
#[specta::specta]
pub async fn estimate_writes(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
    scripts: Vec<String>,
    fields: Option<Vec<FieldValue>>,
) -> AppResult<Vec<WriteEstimate>> {
    let session = state.session(&connection_id).await?;
    Ok(estimate::estimate_writes(session, tab_id, scripts, fields.unwrap_or_default()).await)
}

/// Show the macOS Touch ID / password prompt with `reason` and wait. Succeeds only when the
/// person passed it; cancelling fails with code `CANCELLED`.
#[tauri::command]
#[specta::specta]
pub async fn authenticate_user(reason: String) -> AppResult<()> {
    auth::authenticate(&reason).await
}
