//! What the system calls the few things the app's messages name.

#[cfg(not(windows))]
mod system {
    /// Where passwords are kept.
    pub const SECRETS: &str = "the Keychain";
    /// The computer the app runs on.
    pub const COMPUTER: &str = "this Mac";
    /// How a person proves who they are.
    pub const APPROVAL: &str = "Touch ID";
    /// What the theme follows.
    pub const SYSTEM: &str = "macOS";
    /// How to get an SSH agent going.
    pub const START_AGENT: &str = "Start one";
}

#[cfg(windows)]
mod system {
    pub const SECRETS: &str = "Credential Manager";
    pub const COMPUTER: &str = "this PC";
    pub const APPROVAL: &str = "Windows Hello";
    pub const SYSTEM: &str = "Windows";
    pub const START_AGENT: &str =
        "Turn on the service \"OpenSSH Authentication Agent\" in the Services app of Windows";
}

pub use system::*;

/// How to get PostgreSQL's own programs, of a major version.
pub fn install_postgres(major: u32) -> String {
    if cfg!(windows) {
        format!("version {major} from postgresql.org/download/windows")
    } else {
        format!("brew install postgresql@{major}")
    }
}
