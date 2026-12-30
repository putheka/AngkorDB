//! Try a connection one stage at a time (ANG-166), so that a failure can say where it happened
//! and what to do about it.

use std::net::IpAddr;
use std::time::{Duration, Instant};

use tokio::net::TcpStream;
use tokio_postgres::Client;
use tokio_postgres::tls::MakeTlsConnect;

use crate::db::config::{self, CONNECT_TIMEOUT};
use crate::db::session::{Extras, elapsed_ms, open_tunnel, server_version};
use crate::db::tls::{self, TlsOptions};
use crate::error::{AppError, AppResult, tls_explanation};
use crate::models::connection::{ConnectionConfig, ConnectionInfo, SslMode};
use crate::models::connection_test::{StepStatus, TestField, TestStage, TestStep};

/// Hard limit for what comes after the port is open: TLS, signing in and the first query have no
/// limit of their own, so a server that says nothing could otherwise hang the form.
const ANSWER_TIMEOUT: Duration = Duration::from_secs(6);

/// Where a test stopped.
#[derive(Debug)]
pub struct Stop {
    pub stage: TestStage,
    pub error: AppError,
}

pub struct Probe {
    pub steps: Vec<TestStep>,
    pub outcome: Result<ConnectionInfo, Stop>,
}

/// Connect once with these (possibly unsaved) settings. Nothing is kept open afterwards.
pub async fn probe(config: &ConnectionConfig, password: Option<&str>, extras: Extras) -> Probe {
    let mut walk = Walk {
        config,
        stages: stages_of(config),
        passed: Vec::new(),
    };
    let outcome = walk.run(password, extras).await;
    let failed = outcome.as_ref().err().map(|stop| stop.stage);
    // A server that insists on SSL stops at a stage the settings had left out.
    if let Some(stage) = failed.filter(|s| !walk.stages.contains(s)) {
        let at = walk.stages.iter().position(|s| *s > stage);
        walk.stages.insert(at.unwrap_or(walk.stages.len()), stage);
    }
    let steps = walk
        .stages
        .iter()
        .map(|stage| {
            let passed = walk.passed.iter().find(|(s, _)| s == stage);
            TestStep {
                stage: *stage,
                status: match passed {
                    Some(_) => StepStatus::Ok,
                    None if failed == Some(*stage) => StepStatus::Failed,
                    None => StepStatus::NotRun,
                },
                note: passed.and_then(|(_, note)| note.clone()),
            }
        })
        .collect();
    Probe { steps, outcome }
}

/// A folder with the server's socket in it instead of a host name.
fn is_socket(host: &str) -> bool {
    host.starts_with('/')
}

fn stages_of(config: &ConnectionConfig) -> Vec<TestStage> {
    let mut stages = Vec::new();
    if config.ssh.is_some() {
        stages.push(TestStage::Ssh);
    } else if config.host.parse::<IpAddr>().is_err() && !is_socket(&config.host) {
        stages.push(TestStage::Host);
    }
    stages.push(TestStage::Port);
    if config.ssl_mode != SslMode::Disable {
        stages.push(TestStage::Ssl);
    }
    stages.extend([TestStage::SignIn, TestStage::Database]);
    stages
}

struct Walk<'a> {
    config: &'a ConnectionConfig,
    stages: Vec<TestStage>,
    /// The stages that worked, with what was found.
    passed: Vec<(TestStage, Option<String>)>,
}

impl Walk<'_> {
    fn pass(&mut self, stage: TestStage) {
        if self.stages.contains(&stage) {
            self.passed.push((stage, None));
        }
    }

    async fn run(
        &mut self,
        password: Option<&str>,
        extras: Extras,
    ) -> Result<ConnectionInfo, Stop> {
        let stop = |stage: TestStage| move |error: AppError| Stop { stage, error };
        let started = Instant::now();
        let config = self.config;
        let (host, port) = (config.host.as_str(), config.port);

        // The certificate files are read first: a wrong one fails whatever the server says.
        let mut tls = tls::make_tls(&TlsOptions::of(config, extras.ssl_key_passphrase))
            .map_err(stop(TestStage::Ssl))?;

        let tunnel = open_tunnel(config, extras.ssh)
            .await
            .map_err(stop(TestStage::Ssh))?;
        let pg_config =
            config::pg_config_via(config, password, tunnel.as_ref().map(|t| t.local_port()));

        if is_socket(host) {
            let attempt = async {
                let (client, connection) = pg_config.connect(tls).await?;
                Ok(finish(client, tokio::spawn(connection)).await)
            };
            let answered = self.answer(attempt).await?;
            self.pass(TestStage::Port);
            return self.arrived(answered, started);
        }

        let stream = if let Some(tunnel) = &tunnel {
            self.pass(TestStage::Ssh);
            // The local end of a tunnel always opens; only the SSH server can tell about the rest.
            tunnel
                .reach(host, port)
                .await
                .map_err(stop(TestStage::Port))?;
            TcpStream::connect(("127.0.0.1", tunnel.local_port()))
                .await
                .map_err(|e| stop(TestStage::Port)(AppError::Unreachable(e)))?
        } else {
            let addresses = limited(tokio::net::lookup_host((host, port)), || {
                format!("looking up {host}")
            })
            .await
            .map_err(stop(TestStage::Host))?
            .collect::<Vec<_>>();
            self.pass(TestStage::Host);
            limited(TcpStream::connect(addresses.as_slice()), || {
                format!(
                    "no response from {host}:{port} after {} seconds",
                    CONNECT_TIMEOUT.as_secs()
                )
            })
            .await
            .map_err(stop(TestStage::Port))?
        };
        self.pass(TestStage::Port);

        let attempt = async {
            let Ok(tls) = MakeTlsConnect::<TcpStream>::make_tls_connect(&mut tls, host);
            let (client, connection) = pg_config.connect_raw(stream, tls).await?;
            Ok(finish(client, tokio::spawn(connection)).await)
        };
        let answered = self.answer(attempt).await?;
        self.arrived(answered, started)
    }

    /// Wait for the server's answer, and find the stage a refusal belongs to.
    async fn answer(
        &mut self,
        attempt: impl Future<Output = AppResult<AppResult<Answer>>>,
    ) -> Result<Answer, Stop> {
        let first = if self.stages.contains(&TestStage::Ssl) {
            TestStage::Ssl
        } else {
            TestStage::SignIn
        };
        let (host, port) = (&self.config.host, self.config.port);
        let (stage, error) = match tokio::time::timeout(ANSWER_TIMEOUT, attempt).await {
            Ok(Ok(Ok(answer))) => return Ok(answer),
            // Signed in, and then the first query failed.
            Ok(Ok(Err(error))) => (TestStage::Database, error),
            Ok(Err(error)) => (refused_at(&error, self.config.ssl_mode, first), error),
            Err(_) => (
                first,
                AppError::Timeout(format!(
                    "no response from {host}:{port} after {} seconds",
                    ANSWER_TIMEOUT.as_secs()
                )),
            ),
        };
        for before in [TestStage::Ssl, TestStage::SignIn] {
            if before < stage {
                self.pass(before);
            }
        }
        Err(Stop { stage, error })
    }

    fn arrived(&mut self, answer: Answer, started: Instant) -> Result<ConnectionInfo, Stop> {
        if self.stages.contains(&TestStage::Ssl) {
            self.passed.push((TestStage::Ssl, answer.encryption));
        }
        self.pass(TestStage::SignIn);
        self.pass(TestStage::Database);
        Ok(ConnectionInfo {
            server_version: answer.version,
            latency_ms: elapsed_ms(started),
        })
    }
}

struct Answer {
    version: String,
    encryption: Option<String>,
}

/// The first questions on a connection, which is then closed.
async fn finish<T>(client: Client, driver: tokio::task::JoinHandle<T>) -> AppResult<Answer> {
    let version = server_version(&client).await;
    // Not everything that speaks the protocol has this view (a pooler, say): then it isn't said.
    let encryption = client
        .query_one(
            "SELECT coalesce(version, 'not encrypted') FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
            &[],
        )
        .await
        .ok()
        .and_then(|row| row.try_get(0).ok());
    drop(client);
    driver.abort();
    Ok(Answer {
        version: version?,
        encryption,
    })
}

async fn limited<T>(
    io: impl Future<Output = std::io::Result<T>>,
    what: impl FnOnce() -> String,
) -> AppResult<T> {
    match tokio::time::timeout(CONNECT_TIMEOUT, io).await {
        Ok(result) => result.map_err(AppError::Unreachable),
        Err(_) => Err(AppError::Timeout(what())),
    }
}

const NO_SUCH_DATABASE: &str = "3D000";
const NOT_ALLOWED: &str = "42501";
const NOT_ACCEPTING: &str = "55000";
const WRONG_PASSWORD: &str = "28P01";
const LOGIN_REFUSED: &str = "28000";

/// The server lets nobody in from here without encryption, and there was none.
fn wants_encryption(error: &AppError, mode: SslMode) -> bool {
    let message = error.message();
    matches!(mode, SslMode::Disable | SslMode::Prefer)
        && error.pg_code() == Some(LOGIN_REFUSED)
        && message.contains("pg_hba.conf")
        && (message.contains("no encryption") || message.contains("SSL off"))
}

/// The stage at which the server (or the driver) said no. `first`: the one right after the port
/// opened, for an answer that makes no sense.
fn refused_at(error: &AppError, mode: SslMode, first: TestStage) -> TestStage {
    if wants_encryption(error, mode) {
        return TestStage::Ssl;
    }
    match (error, error.pg_code()) {
        (_, Some(NO_SUCH_DATABASE | NOT_ALLOWED | NOT_ACCEPTING)) => TestStage::Database,
        (_, Some(_)) => TestStage::SignIn,
        (AppError::Tls(_), _) => TestStage::Ssl,
        (AppError::Postgres(e), _) if tls_explanation(e).is_some() => TestStage::Ssl,
        _ if password_missing(error) => TestStage::SignIn,
        _ => first,
    }
}

/// The server asked for a password and the driver had none.
fn password_missing(error: &AppError) -> bool {
    matches!(error, AppError::Postgres(_)) && error.message().contains("password missing")
}

/// What went wrong in words, one thing to try, and the field to look at.
pub fn explain(
    Stop { stage, error }: &Stop,
    config: &ConnectionConfig,
) -> (String, String, Option<TestField>) {
    let ConnectionConfig {
        host,
        port,
        user,
        database,
        ..
    } = config;
    let say =
        |cause: String, advice: &str, field: TestField| (cause, advice.to_owned(), Some(field));
    let timed_out = matches!(error, AppError::Timeout(_));
    match stage {
        TestStage::Host if timed_out => say(
            format!("Looking up {host} took too long."),
            "Check your network connection or VPN.",
            TestField::Host,
        ),
        TestStage::Host => say(
            format!("There is no server called {host}."),
            "Check the spelling, and that you are on the right network or VPN.",
            TestField::Host,
        ),
        TestStage::Ssh => explain_ssh(error, config),
        TestStage::Port if config.ssh.is_some() => say(
            format!("The SSH server can't open {host}:{port}."),
            "Write the host as the SSH server sees it. It is often localhost.",
            TestField::Host,
        ),
        TestStage::Port if is_refused(error) => say(
            format!("{host} answers, but nothing listens on port {port}."),
            "Check the port (PostgreSQL uses 5432 unless told otherwise) and that the server runs.",
            TestField::Port,
        ),
        TestStage::Port => say(
            format!("{host} did not answer on port {port}."),
            "Check the host. A firewall in between, or a VPN that is off, looks like this too.",
            TestField::Host,
        ),
        TestStage::Ssl if wants_encryption(error, config.ssl_mode) => say(
            "The server only lets you in over an encrypted connection.".into(),
            "Set SSL to Require.",
            TestField::Ssl,
        ),
        TestStage::Ssl if error.message().contains("does not support TLS") => say(
            "The server does not offer SSL.".into(),
            "Set SSL to Prefer, or turn SSL on in the server.",
            TestField::Ssl,
        ),
        TestStage::Ssl if is_tls_problem(error) => {
            let message = error.message();
            let message = message.strip_prefix("TLS: ").unwrap_or(&message);
            match message.split_once(". ") {
                Some((cause, advice)) => say(format!("{cause}."), advice, TestField::Ssl),
                None => say(
                    message.to_owned(),
                    "Check the SSL mode and the certificate files.",
                    TestField::Ssl,
                ),
            }
        }
        TestStage::SignIn if password_missing(error) => say(
            "The server asks for a password.".into(),
            "Type the password of this user.",
            TestField::Password,
        ),
        TestStage::SignIn if error.pg_code() == Some(WRONG_PASSWORD) => say(
            format!("The server refused the password of {user}."),
            "Type the password again. If it is right, check the user name.",
            TestField::Password,
        ),
        TestStage::SignIn if error.pg_code() == Some(LOGIN_REFUSED) => {
            if error.message().contains("pg_hba.conf") {
                say(
                    format!("The server has no rule that lets {user} into {database} from here."),
                    "Check the user and database, or ask for a line in the server's pg_hba.conf.",
                    TestField::User,
                )
            } else {
                say(
                    format!("The server does not let {user} sign in."),
                    "Check the user name.",
                    TestField::User,
                )
            }
        }
        TestStage::Database if error.pg_code() == Some(NO_SUCH_DATABASE) => say(
            format!("There is no database called {database} on this server."),
            "Check the name. A database called postgres is almost always there.",
            TestField::Database,
        ),
        TestStage::Database if error.pg_code() == Some(NOT_ALLOWED) => say(
            format!("{user} may not open the database {database}."),
            "Ask for the CONNECT privilege, or sign in as another user.",
            TestField::User,
        ),
        _ => match error.pg_code() {
            Some("53300") => (
                "The server has no free connection.".into(),
                "Close other programs that use it, or try again in a minute.".into(),
                None,
            ),
            Some("57P03") => (
                "The server is starting or stopping.".into(),
                "Try again in a minute.".into(),
                None,
            ),
            Some(_) => (
                error.message(),
                "Look at the server's log for more.".into(),
                None,
            ),
            None => say(
                format!("What listens on {host}:{port} does not answer like PostgreSQL."),
                "Check the port.",
                TestField::Port,
            ),
        },
    }
}

fn is_refused(error: &AppError) -> bool {
    matches!(error, AppError::Unreachable(e) if e.kind() == std::io::ErrorKind::ConnectionRefused)
}

fn is_tls_problem(error: &AppError) -> bool {
    match error {
        AppError::Tls(_) | AppError::Validation(_) => true,
        AppError::Postgres(e) => tls_explanation(e).is_some(),
        _ => false,
    }
}

fn explain_ssh(error: &AppError, config: &ConnectionConfig) -> (String, String, Option<TestField>) {
    let message = error.message();
    let text = message.strip_prefix("SSH: ").unwrap_or(&message);
    let (host, user) = config
        .ssh
        .as_ref()
        .map(|ssh| (ssh.host.as_str(), ssh.user.as_str()))
        .unwrap_or_default();
    if error.host_key().is_some() {
        return (message.clone(), String::new(), None);
    }
    if text.to_lowercase().contains("jump host") {
        return (
            format!("The jump host stopped the tunnel: {text}."),
            "Check the settings of the jump host.".into(),
            Some(TestField::JumpHost),
        );
    }
    if let AppError::Validation(_) = error {
        let field = if text.contains("SSH password") {
            TestField::SshSecret
        } else {
            TestField::SshKey
        };
        return (
            text.to_owned(),
            "Check how you sign in to the SSH server.".into(),
            Some(field),
        );
    }
    if text.contains("refused the login") {
        return (
            format!("The SSH server refused the login of {user}."),
            "Check the SSH user, and its password or key.".into(),
            Some(TestField::SshUser),
        );
    }
    (
        format!("The SSH server {host} can't be reached."),
        "Check the SSH host and port, and your network or VPN.".into(),
        Some(TestField::SshHost),
    )
}
