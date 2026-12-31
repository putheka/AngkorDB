//! The SQL editor tab: run scripts, stop them, and find the statement under the cursor.

use tauri::State;

use crate::db::{activity, explain, fields, query, script};
use crate::error::AppResult;
use crate::models::activity::QueryWait;
use crate::models::explain::ExplainRun;
use crate::models::fields::{FieldValue, QueryField};
use crate::models::query::{
    QueryRun, StatementOutcome, StatementSpan, TextRange, TransactionStatus,
};
use crate::state::AppState;
use crate::storage::history::{self, RowCount};

/// Run the statements of `sql` one after another on the query tab's own connection. A
/// statement that fails ends the run and is reported as the last result. `fields` has the values
/// of the `:name` fields in it.
#[tauri::command]
#[specta::specta]
pub async fn run_query(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
    sql: String,
    fields: Option<Vec<FieldValue>>,
) -> AppResult<QueryRun> {
    let session = state.session(&connection_id).await?;
    let run = query::run_with_fields(&session, &tab_id, &sql, &fields.unwrap_or_default()).await?;
    remember(&state, &connection_id, &sql, &run);
    Ok(run)
}

/// Put every statement that was run into the history. Never fails the run: a history that
/// can't be written is not worth an error on a query that worked.
fn remember(state: &AppState, connection_id: &str, sql: &str, run: &QueryRun) {
    let ran_at = history::now_ms();
    let statements = script::split(sql);
    for result in &run.statements {
        let Some(statement) = statements
            .iter()
            .find(|s| s.utf16_start == result.range.start)
        else {
            continue;
        };
        let ok = !matches!(result.outcome, StatementOutcome::Error { .. });
        if let Err(error) = state.history().add(
            connection_id,
            &sql[statement.start..statement.end],
            ran_at,
            result.duration_ms,
            ok,
            rows_of(&result.outcome),
        ) {
            eprintln!("could not record query history: {error}");
        }
    }
}

/// The rows a statement returned or changed; `None` when it is not about rows (`CREATE TABLE`).
fn rows_of(outcome: &StatementOutcome) -> Option<RowCount> {
    match outcome {
        StatementOutcome::Rows {
            rows, truncated, ..
        } => Some(RowCount {
            count: u32::try_from(rows.len()).unwrap_or(u32::MAX),
            more: *truncated,
        }),
        StatementOutcome::Command { command, affected }
            if ["INSERT", "UPDATE", "DELETE", "MERGE", "COPY"].contains(&command.as_str()) =>
        {
            Some(RowCount {
                count: *affected,
                more: false,
            })
        }
        StatementOutcome::Command { .. } | StatementOutcome::Error { .. } => None,
    }
}

/// `EXPLAIN` the one statement in `sql` on the tab's connection. With `analyze` the statement
/// is run (`EXPLAIN (ANALYZE, BUFFERS)`) inside a transaction that is rolled back.
#[tauri::command]
#[specta::specta]
pub async fn explain_query(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
    sql: String,
    analyze: bool,
    fields: Option<Vec<FieldValue>>,
) -> AppResult<ExplainRun> {
    let session = state.session(&connection_id).await?;
    explain::explain(
        &session,
        &tab_id,
        &sql,
        analyze,
        &fields.unwrap_or_default(),
    )
    .await
}

/// The `:name` fields in `sql`, with the types Postgres gives them. Nothing is run.
#[tauri::command]
#[specta::specta]
pub async fn query_fields(
    state: State<'_, AppState>,
    connection_id: String,
    sql: String,
) -> AppResult<Vec<QueryField>> {
    let session = state.session(&connection_id).await?;
    let client = session.meta().await?;
    fields::fields_of(&client, &sql).await
}

/// Ask the server to stop what the tab is running. `false` if the tab has no connection yet.
#[tauri::command]
#[specta::specta]
pub async fn cancel_query(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<bool> {
    let session = state.session(&connection_id).await?;
    session.cancel_tab(&tab_id).await
}

/// Who holds the lock the tab's query waits for. `None` when it is not waiting for one.
#[tauri::command]
#[specta::specta]
pub async fn query_wait(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<Option<QueryWait>> {
    let session = state.session(&connection_id).await?;
    let Some(pid) = session.tab_pid(&tab_id) else {
        return Ok(None);
    };
    let client = session.meta().await?;
    let mut wait = activity::waits_for(&client, pid).await?;
    for blocker in wait.iter_mut().flat_map(|w| &mut w.blockers) {
        blocker.tab_id = session.tab_of_pid(blocker.pid);
    }
    Ok(wait)
}

/// `COMMIT` the transaction the tab has open, and say where it stands after.
#[tauri::command]
#[specta::specta]
pub async fn commit_query_tab(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<TransactionStatus> {
    let session = state.session(&connection_id).await?;
    query::finish_transaction(&session, &tab_id, true).await
}

/// `ROLLBACK` the transaction the tab has open (the only way out of a failed one).
#[tauri::command]
#[specta::specta]
pub async fn rollback_query_tab(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<TransactionStatus> {
    let session = state.session(&connection_id).await?;
    query::finish_transaction(&session, &tab_id, false).await
}

/// Where the tab's transaction stands, without running anything: to look again after a
/// `COMMIT` that failed.
#[tauri::command]
#[specta::specta]
pub async fn query_tab_transaction(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<TransactionStatus> {
    let session = state.session(&connection_id).await?;
    query::tab_transaction(&session, &tab_id).await
}

/// Close the tab's connection. Nothing to do if the connection is already gone.
#[tauri::command]
#[specta::specta]
pub async fn close_query_tab(
    state: State<'_, AppState>,
    connection_id: String,
    tab_id: String,
) -> AppResult<()> {
    if let Ok(session) = state.session(&connection_id).await {
        session.close_tab(&tab_id).await;
    }
    Ok(())
}

/// Where every statement of `sql` is, for the marks in the editor's margin. Split like a run
/// splits it, so a mark is always on what would run; no connection needed.
#[tauri::command]
#[specta::specta]
pub fn split_sql(sql: String) -> Vec<StatementSpan> {
    script::split(&sql)
        .iter()
        .map(|s| StatementSpan {
            start: s.utf16_start,
            code: s.utf16_code,
            end: s.utf16_end,
            terminated_end: s.utf16_terminated_end,
        })
        .collect()
}

/// The statement of `sql` that `cursor` (a UTF-16 offset) is in, or `None` if the text holds
/// none. Used for "run the current statement"; no connection needed.
#[tauri::command]
#[specta::specta]
pub fn statement_at(sql: String, cursor: u32) -> Option<TextRange> {
    let statements = script::split(&sql);
    script::statement_at(&statements, cursor).map(|s| TextRange {
        start: s.utf16_start,
        end: s.utf16_end,
    })
}
