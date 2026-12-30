//! Run SQL typed into a query tab on that tab's own connection (ANG-20, ANG-8 D3/D4).
//!
//! The text is split into statements ([`script`]) and run one after another; the first error
//! stops the script. Each statement goes through two steps:
//!
//! 1. `prepare`: the server parses it, which gives the column names and types of a `SELECT`
//!    (the simple protocol sends names only) and a precise error position for a syntax error.
//! 2. the simple query protocol: every value arrives as text, the same for every type.
//!
//! Because the tab keeps one connection, `SET`, temp tables and an open transaction last from
//! one run to the next.

use std::time::Instant;

use futures_util::StreamExt;
use tokio_postgres::error::SqlState;
use tokio_postgres::{Client, SimpleQueryMessage};

use crate::db::classify;
use crate::db::script::{self, Statement};
use crate::db::session::Session;
use crate::error::{AppError, AppErrorPayload, AppResult};
use crate::models::connection::SafeMode;
use crate::models::query::{
    QueryRun, StatementOutcome, StatementResult, TextRange, TransactionStatus, TxState,
};
use crate::models::rows::ResultColumn;

/// Rows kept per statement. More are not read: the query is cancelled, so a `SELECT *` on a
/// huge table neither fills memory nor keeps the connection busy.
pub const MAX_ROWS: usize = 10_000;

/// Postgres OID of `boolean`. The simple protocol sends `t` / `f`.
const BOOL_OID: u32 = 16;
/// `text`, for columns whose type we don't know.
const TEXT_OID: u32 = 25;
/// SQLSTATE of a cancelled query.
const QUERY_CANCELED: &str = "57014";

/// Run every statement of `sql` on the tab's connection. Only a failure to get a connection is
/// an `Err`; a statement that fails is the last entry of the result.
pub async fn run_script(session: &Session, tab_id: &str, sql: &str) -> AppResult<QueryRun> {
    let turn = session.tab_turn(tab_id);
    let _turn = turn.lock().await;
    let client = session.tab_client(tab_id).await?;
    let started = Instant::now();

    let mut statements = Vec::new();
    for statement in script::split(sql) {
        // The safe mode may change while a long script runs. If the server can't be told, the
        // statement is not sent.
        let guarded = session.guard_tab(tab_id, &client).await;
        // The server refuses writes on a read-only connection, but a statement could switch
        // that off for the session; those are not sent.
        let read_only = session.config().safe_mode == SafeMode::ReadOnly;
        let result = if let Err(error) = guarded {
            failed_before(&statement, &error)
        } else if read_only
            && classify::classify(&sql[statement.start..statement.end]).unlocks_writes
        {
            blocked(&statement)
        } else {
            run_statement(session, tab_id, &client, sql, &statement).await
        };
        let failed = matches!(result.outcome, StatementOutcome::Error { .. });
        statements.push(result);
        if failed {
            break;
        }
    }
    let transaction = transaction_status(session, tab_id, &client).await;
    Ok(QueryRun {
        statements,
        duration_ms: millis(started),
        transaction,
    })
}

/// Is the connection inside a transaction block?
///
/// The client library doesn't hand over the server's "in transaction" flag, so the server is
/// asked. `None`: the connection is gone, and the transaction with it. `now()` is when the transaction began and `statement_timestamp()` when this statement
/// did: they are the same for a statement of its own, and apart once a `BEGIN` came before. It
/// has to be the simple protocol: the extended one starts the statement clock again for each
/// of its messages, which makes every statement look like it is inside a transaction.
pub(crate) async fn transaction_state(client: &Client) -> Option<TxState> {
    match client
        .simple_query("SELECT now() <> statement_timestamp()")
        .await
    {
        Ok(messages) => {
            let open = messages
                .iter()
                .any(|m| matches!(m, SimpleQueryMessage::Row(row) if row.get(0) == Some("t")));
            Some(if open { TxState::Open } else { TxState::Idle })
        }
        // After an error inside the transaction every statement is refused until a rollback.
        Err(e) if e.code() == Some(&SqlState::IN_FAILED_SQL_TRANSACTION) => Some(TxState::Failed),
        Err(_) => None,
    }
}

/// The tab's transaction now, and whether one was lost since it was last asked: remembered for
/// the next time the connection is replaced.
async fn transaction_status(session: &Session, tab_id: &str, client: &Client) -> TransactionStatus {
    let state = transaction_state(client).await;
    match state {
        Some(state) => session.set_transaction(tab_id, state),
        None => session.transaction_lost(tab_id),
    }
    TransactionStatus {
        state: state.unwrap_or(TxState::Idle),
        lost: session.take_transaction_lost(tab_id),
    }
}

/// Where the tab's transaction stands, without running anything.
pub async fn tab_transaction(session: &Session, tab_id: &str) -> AppResult<TransactionStatus> {
    let turn = session.tab_turn(tab_id);
    let _turn = turn.lock().await;
    let client = session.tab_client(tab_id).await?;
    Ok(transaction_status(session, tab_id, &client).await)
}

/// End the tab's transaction with `COMMIT` or `ROLLBACK`. A failed `COMMIT` (a deferred
/// constraint, say) is an error with the server's words; the transaction is over after it all
/// the same, which `tab_transaction` then says.
pub async fn finish_transaction(
    session: &Session,
    tab_id: &str,
    commit: bool,
) -> AppResult<TransactionStatus> {
    let turn = session.tab_turn(tab_id);
    let _turn = turn.lock().await;
    let client = session.tab_client(tab_id).await?;
    let ended = client
        .batch_execute(if commit { "COMMIT" } else { "ROLLBACK" })
        .await;
    let status = transaction_status(session, tab_id, &client).await;
    ended?;
    Ok(status)
}

/// The result shown for a statement a read-only connection refuses to send.
fn blocked(statement: &Statement) -> StatementResult {
    let error = AppError::Validation(
        "This connection is read-only, so a statement that could make the session writable is \
         not run. Change the connection's safe mode to write."
            .into(),
    );
    failed_before(statement, &error)
}

/// The result of a statement that was not sent.
fn failed_before(statement: &Statement, error: &AppError) -> StatementResult {
    StatementResult {
        range: TextRange {
            start: statement.utf16_start,
            end: statement.utf16_end,
        },
        duration_ms: 0,
        notices: Vec::new(),
        outcome: StatementOutcome::Error {
            error: AppErrorPayload::from(error),
            offset: Some(statement.utf16_start),
        },
    }
}

async fn run_statement(
    session: &Session,
    tab_id: &str,
    client: &Client,
    sql: &str,
    statement: &Statement,
) -> StatementResult {
    let text = &sql[statement.start..statement.end];
    let started = Instant::now();
    let outcome = match execute(session, tab_id, client, text).await {
        Ok(outcome) => outcome,
        Err(error) => error_outcome(&error, text, statement.utf16_start),
    };
    StatementResult {
        range: TextRange {
            start: statement.utf16_start,
            end: statement.utf16_end,
        },
        duration_ms: millis(started),
        outcome,
        notices: session.take_notices(tab_id),
    }
}

async fn execute(
    session: &Session,
    tab_id: &str,
    client: &Client,
    text: &str,
) -> AppResult<StatementOutcome> {
    let prepared = client.prepare(text).await?;
    let mut columns: Vec<ResultColumn> = prepared
        .columns()
        .iter()
        .map(|c| ResultColumn {
            name: c.name().to_owned(),
            type_oid: c.type_().oid(),
            type_name: c.type_().name().to_owned(),
        })
        .collect();
    drop(prepared);

    let mut stream = std::pin::pin!(client.simple_query_raw(text).await?);
    let mut rows: Vec<Vec<Option<String>>> = Vec::new();
    let mut affected = 0u64;
    let mut returned_rows = !columns.is_empty();
    let mut truncated = false;

    while let Some(message) = stream.next().await {
        let message = match message {
            Ok(message) => message,
            // We cancelled it ourselves after the row cap: that's the expected end.
            Err(e) if truncated && is_canceled(&e) => break,
            Err(e) => return Err(e.into()),
        };
        match message {
            SimpleQueryMessage::RowDescription(described) => {
                returned_rows = true;
                if columns.is_empty() {
                    columns = described
                        .iter()
                        .map(|c| ResultColumn {
                            name: c.name().to_owned(),
                            type_oid: TEXT_OID,
                            type_name: "text".to_owned(),
                        })
                        .collect();
                }
            }
            SimpleQueryMessage::Row(row) if !truncated => {
                if rows.len() >= MAX_ROWS {
                    truncated = true;
                    // Keep reading until the server confirms it stopped, so the connection is
                    // idle again for the next statement; what arrives meanwhile is dropped.
                    session.cancel_tab(tab_id).await?;
                    continue;
                }
                let mut cells = Vec::with_capacity(row.len());
                for i in 0..row.len() {
                    let value = row.try_get(i)?;
                    let is_bool = columns.get(i).is_some_and(|c| c.type_oid == BOOL_OID);
                    cells.push(value.map(|v| match (is_bool, v) {
                        (true, "t") => "true".to_owned(),
                        (true, "f") => "false".to_owned(),
                        _ => v.to_owned(),
                    }));
                }
                rows.push(cells);
            }
            SimpleQueryMessage::CommandComplete(count) => affected = count,
            _ => {}
        }
    }

    Ok(if returned_rows {
        StatementOutcome::Rows {
            columns,
            rows,
            truncated,
        }
    } else {
        StatementOutcome::Command {
            command: command_word(text),
            affected: u32::try_from(affected).unwrap_or(u32::MAX),
        }
    })
}

/// Did the server stop this query because of a cancel request?
fn is_canceled(error: &tokio_postgres::Error) -> bool {
    error
        .code()
        .is_some_and(|code| code.code() == QUERY_CANCELED)
}

/// The first word of the statement in capitals (`UPDATE`, `CREATE`), skipping comments.
pub(crate) fn command_word(text: &str) -> String {
    let mut rest = text;
    loop {
        rest = rest.trim_start();
        if let Some(after) = rest.strip_prefix("--") {
            rest = after.split_once('\n').map_or("", |(_, tail)| tail);
        } else if let Some(after) = rest.strip_prefix("/*") {
            rest = after.split_once("*/").map_or("", |(_, tail)| tail);
        } else {
            break;
        }
    }
    rest.split(|c: char| !c.is_alphabetic())
        .next()
        .unwrap_or("")
        .to_uppercase()
}

/// A failed statement as the UI shows it. The server's position (1-based, in characters of the
/// statement) becomes an offset into the whole script, in UTF-16 units.
fn error_outcome(error: &AppError, statement_text: &str, statement_start: u32) -> StatementOutcome {
    let payload = AppErrorPayload::from(error);
    let offset = payload
        .position
        .map(|position| script_offset(statement_text, statement_start, position));
    StatementOutcome::Error {
        error: payload,
        offset,
    }
}

/// The server's position (1-based, in characters of the statement) as an offset into the whole
/// script in UTF-16 units, which is how the editor counts.
fn script_offset(statement_text: &str, statement_start: u32, position: u32) -> u32 {
    let before: u32 = statement_text
        .chars()
        .take(position.saturating_sub(1) as usize)
        .map(|c| c.len_utf16() as u32)
        .sum();
    statement_start + before
}

fn millis(since: Instant) -> u32 {
    u32::try_from(since.elapsed().as_millis()).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_error_position_counts_the_way_the_editor_does() {
        // Khmer letters are one UTF-16 unit each, an emoji is two; the server counts both as one.
        assert_eq!(script_offset("SELECT 'ខ្មែរ', nope", 0, 17), 16);
        assert_eq!(script_offset("SELECT '🙂', nope", 0, 13), 13);
        // In a later statement the offset starts where that statement does.
        assert_eq!(script_offset("SELECT nope", 40, 8), 47);
    }

    #[test]
    fn command_word_skips_comments_and_case() {
        assert_eq!(command_word("update t set x = 1"), "UPDATE");
        assert_eq!(
            command_word("  -- note\n  Insert INTO t VALUES (1)"),
            "INSERT"
        );
        assert_eq!(command_word("/* a */ /* b */ create table t ()"), "CREATE");
        assert_eq!(command_word("(select 1)"), "");
    }
}
