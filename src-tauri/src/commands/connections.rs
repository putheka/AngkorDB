//! Saved connections: CRUD, testing, URL import, and opening/closing a database session.

use std::sync::Arc;

use tauri::State;

use crate::db::attempt::{Attempt, ConnectStage};
use crate::db::probe::{Probe, explain, probe};
use crate::db::session::Extras;
use crate::db::ssh::{self, SshSetup};
use crate::db::{connection_text, local_servers, session};
use crate::error::{AppError, AppErrorPayload, AppResult};
use crate::models::connection::{
    ConnectionConfig, ConnectionHealth, ConnectionInfo, LocalServer, ParsedConnectionUrl,
    PasswordChange, SshAlias, SshAuth, SshTestResult,
};
use crate::models::connection_test::{ConnectionTest, TestFailure};
use crate::state::AppState;

/// If the SSH tunnel stopped at a host key that can be trusted, remember it for `trust_ssh_host`.
fn note_host_key(state: &AppState, error: AppError) -> AppError {
    if let Some(problem) = error.host_key() {
        state.remember_host_key(problem.clone());
    }
    error
}

#[tauri::command]
#[specta::specta]
pub async fn list_connections(state: State<'_, AppState>) -> AppResult<Vec<ConnectionConfig>> {
    state.connections().list()
}

/// Create (empty `config.id`) or update a connection. Returns the saved connection.
#[tauri::command]
#[specta::specta]
pub async fn save_connection(
    state: State<'_, AppState>,
    config: ConnectionConfig,
    password: PasswordChange,
    ssh_secret: Option<PasswordChange>,
    ssl_key_secret: Option<PasswordChange>,
    ssh_jump_secret: Option<PasswordChange>,
) -> AppResult<ConnectionConfig> {
    let saved = state
        .connections()
        .save_with_all(
            config,
            password,
            ssh_secret.unwrap_or(PasswordChange::Keep),
            ssl_key_secret.unwrap_or(PasswordChange::Keep),
            ssh_jump_secret.unwrap_or(PasswordChange::Keep),
        )
        .await?;
    // The other settings count from the next time it connects; this one protects data now.
    state.follow_safe_mode(&saved.id).await;
    Ok(saved)
}

/// Delete a connection and its saved password; closes it first if it is open.
#[tauri::command]
#[specta::specta]
pub async fn delete_connection(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.remove_session(&id).await;
    state.connections().delete(&id).await?;
    // What was open in it is no use any more. Failing to forget it is not worth failing for.
    let _ = state.workspaces().forget(&id);
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub async fn duplicate_connection(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<ConnectionConfig> {
    state.connections().duplicate(&id).await
}

/// Try to connect with the form values, without saving, one stage at a time. A stage that fails
/// is part of the answer, with what to do about it; an error means the test could not start.
#[tauri::command]
#[specta::specta]
pub async fn test_connection(
    state: State<'_, AppState>,
    config: ConnectionConfig,
    password: PasswordChange,
    ssh_secret: Option<PasswordChange>,
    ssl_key_secret: Option<PasswordChange>,
    ssh_jump_secret: Option<PasswordChange>,
) -> AppResult<ConnectionTest> {
    let (config, secrets) = state
        .connections()
        .resolve_for_test_full(
            config,
            password,
            ssh_secret.unwrap_or(PasswordChange::Keep),
            ssl_key_secret.unwrap_or(PasswordChange::Keep),
            ssh_jump_secret.unwrap_or(PasswordChange::Keep),
        )
        .await?;
    let extras = Extras {
        ssh: Some(SshSetup {
            known_hosts: state.known_hosts().to_path_buf(),
            jump_secret: secrets.jump,
            ..SshSetup::new(secrets.ssh)
        }),
        ssl_key_passphrase: secrets.ssl_key,
        attempt: None,
    };
    let Probe { steps, outcome } = probe(&config, secrets.password.as_deref(), extras).await;
    let (info, failure) = match outcome {
        Ok(info) => (Some(info), None),
        Err(stop) => {
            let (cause, advice, field) = explain(&stop, &config);
            let error = AppErrorPayload::from(&note_host_key(&state, stop.error));
            let failure = TestFailure {
                cause,
                advice,
                field,
                error,
            };
            (None, Some(failure))
        }
    };
    Ok(ConnectionTest {
        steps,
        info,
        failure,
    })
}

/// Try the SSH leg of the form alone: log in to the SSH server (checking its host key) and ask it
/// to open the database's host and port. Nothing is saved.
#[tauri::command]
#[specta::specta]
pub async fn test_ssh(
    state: State<'_, AppState>,
    config: ConnectionConfig,
    ssh_secret: Option<PasswordChange>,
    ssh_jump_secret: Option<PasswordChange>,
) -> AppResult<SshTestResult> {
    let (config, secrets) = state
        .connections()
        .resolve_for_test_full(
            config,
            PasswordChange::Keep,
            ssh_secret.unwrap_or(PasswordChange::Keep),
            PasswordChange::Keep,
            ssh_jump_secret.unwrap_or(PasswordChange::Keep),
        )
        .await?;
    let (ssh_secret, jump_secret) = (secrets.ssh, secrets.jump);
    let Some(settings) = config.ssh.as_ref() else {
        return Err(AppError::Validation(
            "This connection does not use an SSH tunnel.".into(),
        ));
    };
    if settings.auth == SshAuth::Password && ssh_secret.is_none() {
        return Err(AppError::Validation("Enter the SSH password.".into()));
    }
    if settings
        .jump
        .as_ref()
        .is_some_and(|j| j.auth == SshAuth::Password)
        && jump_secret.is_none()
    {
        return Err(AppError::Validation(
            "Enter the jump host's password.".into(),
        ));
    }
    let setup = SshSetup {
        known_hosts: state.known_hosts().to_path_buf(),
        jump_secret,
        ..SshSetup::new(ssh_secret)
    };
    let report = ssh::test(settings, &setup, &config.host, config.port)
        .await
        .map_err(|e| note_host_key(&state, e))?;
    Ok(SshTestResult {
        fingerprint: report.fingerprint,
        key_type: report.key_type,
        reaches_database: report.reaches_database,
        database_problem: report.database_problem,
    })
}

/// What `~/.ssh/config` says about a host name (an alias, or a name with settings of its own),
/// to fill the SSH section from. `None` when the file doesn't mention it.
#[tauri::command]
#[specta::specta]
pub async fn resolve_ssh_alias(host: String) -> AppResult<Option<SshAlias>> {
    let host = host.trim().to_owned();
    if host.is_empty() {
        return Ok(None);
    }
    tokio::task::spawn_blocking(move || crate::db::ssh_config::lookup_in_home(&host))
        .await
        .map_err(|e| AppError::Internal(e.to_string()))
}

/// Trust the SSH host key that the last attempt stopped at (identified by its fingerprint):
/// it is added to known_hosts, as `ssh` does when you answer "yes". Then try again.
#[tauri::command]
#[specta::specta]
pub async fn trust_ssh_host(state: State<'_, AppState>, fingerprint: String) -> AppResult<()> {
    let problem = state.take_host_key(&fingerprint).ok_or_else(|| {
        AppError::Validation(
            "That host key is not waiting to be trusted. Try connecting again.".into(),
        )
    })?;
    ssh::trust(&problem, state.known_hosts())
}

/// Who is signed in to this computer: the user name `psql` takes when none is given.
fn os_user() -> String {
    let name = if cfg!(windows) { "USERNAME" } else { "USER" };
    std::env::var(name).unwrap_or_default()
}

/// PostgreSQL servers that answer on the usual ports of this computer.
#[tauri::command]
#[specta::specta]
pub async fn find_local_servers() -> AppResult<Vec<LocalServer>> {
    let ports = local_servers::find(local_servers::USUAL_PORTS).await;
    let user = os_user();
    Ok(ports
        .into_iter()
        .map(|port| LocalServer {
            port,
            user: user.clone(),
        })
        .collect())
}

/// Fill the connection form from a `postgres://` URL, a `psql` command or a line of an env file.
#[tauri::command]
#[specta::specta]
pub async fn parse_connection_url(url: String) -> AppResult<ParsedConnectionUrl> {
    connection_text::parse_connection_text(&url, &os_user())
}

/// Open a saved connection (replaces an already open session of the same connection).
#[tauri::command]
#[specta::specta]
pub async fn connect_connection(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<ConnectionInfo> {
    let session = {
        let running = state.attempts().begin(&id);
        let opening = open_saved(&state, &id, Arc::clone(&running.attempt));
        running.attempt.run(opening).await?
    };
    let info = session.info().clone();
    state.insert_session(session).await;
    Ok(info)
}

/// Open a saved connection with its saved secrets.
async fn open_saved(
    state: &AppState,
    id: &str,
    attempt: Arc<Attempt>,
) -> AppResult<session::Session> {
    let config = state.connections().get(id)?;
    let password = state.connections().password(id).await?;
    let extras = Extras {
        ssh: Some(SshSetup {
            known_hosts: state.known_hosts().to_path_buf(),
            jump_secret: state.connections().ssh_jump_secret(id).await?,
            ..SshSetup::new(state.connections().ssh_secret(id).await?)
        }),
        ssl_key_passphrase: state.connections().ssl_key_secret(id).await?,
        attempt: Some(attempt),
    };
    session::Session::open_with(config, password.as_deref(), extras)
        .await
        .map_err(|e| note_host_key(state, e))
}

/// What opening this connection is waiting for. `None` when it is not being opened.
#[tauri::command]
#[specta::specta]
pub fn connect_stage(state: State<'_, AppState>, id: String) -> Option<ConnectStage> {
    state.attempts().stage(&id)
}

/// Stop opening a connection: its `connect_connection` ends with a `CANCELLED` error. `false`
/// when it is not being opened (any more).
#[tauri::command]
#[specta::specta]
pub fn cancel_connect(state: State<'_, AppState>, id: String) -> bool {
    state.attempts().cancel(&id)
}

/// How the open connection is doing. Asking also checks it, and replaces it when it was lost (the
/// laptop slept, the network changed): so a connection that is polled this way is already back
/// when the next query is run. Nothing the person ran is ever sent again.
#[tauri::command]
#[specta::specta]
pub async fn connection_health(
    state: State<'_, AppState>,
    connection_id: String,
) -> AppResult<ConnectionHealth> {
    let session = state.session(&connection_id).await?;
    // The check and the new connection take as long as they take; not forever.
    let limit = std::time::Duration::from_secs(12);
    let lost = match tokio::time::timeout(limit, session.check()).await {
        Ok(Ok(())) => None,
        Ok(Err(e)) => Some(e.message()),
        Err(_) => Some("the server does not answer".to_owned()),
    };
    Ok(ConnectionHealth {
        lost,
        reconnects: session.health().reconnects,
        lost_transactions: session.take_lost_transactions(),
    })
}

#[tauri::command]
#[specta::specta]
pub async fn disconnect_connection(state: State<'_, AppState>, id: String) -> AppResult<()> {
    state.remove_session(&id).await;
    Ok(())
}
