//! Connections being opened (ANG-167): how far each one is, and stopping it.
//!
//! Stopping drops the work where it is. Everything it had open (the SSH login, the tunnel's local
//! port, the database connection) belongs to that work and closes with it.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};

use serde::Serialize;
use tokio::sync::Notify;

use crate::error::{AppError, AppResult};

/// What opening a connection is waiting for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ConnectStage {
    /// The Keychain, which may be asking the person.
    Secrets,
    /// The SSH server (and the jump host before it).
    Ssh,
    /// The database server.
    Database,
}

/// One connection being opened.
#[derive(Debug)]
pub struct Attempt {
    stage: Mutex<ConnectStage>,
    stopped: AtomicBool,
    stop: Notify,
}

impl Default for Attempt {
    fn default() -> Self {
        Self {
            stage: Mutex::new(ConnectStage::Secrets),
            stopped: AtomicBool::new(false),
            stop: Notify::new(),
        }
    }
}

impl Attempt {
    pub fn reach(&self, stage: ConnectStage) {
        *self.stage.lock().unwrap_or_else(PoisonError::into_inner) = stage;
    }

    pub fn stage(&self) -> ConnectStage {
        *self.stage.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub fn cancel(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        // Kept for the one that waits, also when it does not wait yet.
        self.stop.notify_one();
    }

    /// Do the work until it is done or [`Attempt::cancel`] is called, whichever is first.
    pub async fn run<T>(&self, work: impl Future<Output = AppResult<T>>) -> AppResult<T> {
        let cancelled = || AppError::Cancelled("Connecting was cancelled.".into());
        let done = tokio::select! {
            biased;
            () = self.stop.notified() => return Err(cancelled()),
            done = work => done,
        };
        // Cancelled in the moment it finished: the person said no, so it is no.
        if self.stopped.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        done
    }
}

/// The connections being opened, by connection id.
#[derive(Default)]
pub struct Attempts(Mutex<HashMap<String, Arc<Attempt>>>);

impl Attempts {
    /// Note that a connection is being opened, for as long as the answer is kept.
    pub fn begin(&self, connection_id: &str) -> Running<'_> {
        let attempt = Arc::new(Attempt::default());
        self.lock()
            .insert(connection_id.to_owned(), Arc::clone(&attempt));
        Running {
            attempts: self,
            connection_id: connection_id.to_owned(),
            attempt,
        }
    }

    pub fn stage(&self, connection_id: &str) -> Option<ConnectStage> {
        self.lock().get(connection_id).map(|a| a.stage())
    }

    /// Stop opening a connection. `false` when it is not being opened (any more).
    pub fn cancel(&self, connection_id: &str) -> bool {
        let attempt = self.lock().get(connection_id).cloned();
        if let Some(attempt) = &attempt {
            attempt.cancel();
        }
        attempt.is_some()
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Arc<Attempt>>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// See [`Attempts::begin`].
pub struct Running<'a> {
    attempts: &'a Attempts,
    connection_id: String,
    pub attempt: Arc<Attempt>,
}

impl Drop for Running<'_> {
    fn drop(&mut self) {
        let mut all = self.attempts.lock();
        // Only its own entry: the same connection may be being opened again.
        if all
            .get(&self.connection_id)
            .is_some_and(|a| Arc::ptr_eq(a, &self.attempt))
        {
            all.remove(&self.connection_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cancelling_before_during_and_as_it_finishes() {
        let early = Attempt::default();
        early.cancel();
        let never = early.run(std::future::pending::<AppResult<()>>()).await;
        assert!(matches!(never, Err(AppError::Cancelled(_))));

        // The work itself is what cancels here: it is done, and cancelled, at once.
        let late = Attempt::default();
        let both = late
            .run(async {
                late.cancel();
                Ok(())
            })
            .await;
        assert!(matches!(both, Err(AppError::Cancelled(_))));

        assert_eq!(Attempt::default().run(async { Ok(7) }).await.unwrap(), 7);
    }

    #[test]
    fn an_older_attempt_does_not_remove_a_newer_one() {
        let attempts = Attempts::default();
        assert!(!attempts.cancel("a"));
        let first = attempts.begin("a");
        let second = attempts.begin("a");
        second.attempt.reach(ConnectStage::Database);
        drop(first);
        assert_eq!(attempts.stage("a"), Some(ConnectStage::Database));
        assert!(attempts.cancel("a"));
        drop(second);
        assert_eq!(attempts.stage("a"), None);
    }
}
