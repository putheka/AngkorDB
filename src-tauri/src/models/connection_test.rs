//! What a connection test reports: the stages on the way to the database, and where it stopped.

use serde::Serialize;

use crate::error::AppErrorPayload;
use crate::models::connection::ConnectionInfo;

/// The stages of connecting, in order. Only those that apply to the settings are listed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TestStage {
    /// Look up the host's address. Not for an IP address, nor behind an SSH server.
    Host,
    /// Log in to the SSH server.
    Ssh,
    /// Open the database's port (as seen from the SSH server, when there is one).
    Port,
    /// Encrypt the connection.
    Ssl,
    /// User and password.
    SignIn,
    /// Open the database.
    Database,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum StepStatus {
    Ok,
    Failed,
    /// An earlier stage failed first.
    NotRun,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TestStep {
    pub stage: TestStage,
    pub status: StepStatus,
    /// What was found: `TLSv1.3`, `not encrypted`.
    pub note: Option<String>,
}

/// The field of the form to look at.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TestField {
    Host,
    Port,
    User,
    Password,
    Database,
    Ssl,
    SshHost,
    SshUser,
    SshSecret,
    SshKey,
    JumpHost,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TestFailure {
    /// What went wrong, in one sentence.
    pub cause: String,
    /// One thing to try.
    pub advice: String,
    pub field: Option<TestField>,
    /// The error as it came. It never holds a password or key: none of them is put in a message.
    pub error: AppErrorPayload,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTest {
    pub steps: Vec<TestStep>,
    /// When every stage worked.
    pub info: Option<ConnectionInfo>,
    pub failure: Option<TestFailure>,
}
