//! Saved connections: JSON file + secret store, no database needed.

use std::fs;
use std::sync::Arc;

use angkordb_lib::models::connection::{
    ColorTag, ConnectionConfig, PasswordChange, SafeMode, SshAuth, SshConfig, SslFiles, SslMode,
};
use angkordb_lib::storage::ConnectionManager;
use angkordb_lib::storage::connections::FILE_NAME;
use angkordb_lib::storage::secrets::{MemorySecrets, SecretStore};
use tempfile::TempDir;

struct Fixture {
    dir: TempDir,
    secrets: Arc<MemorySecrets>,
    manager: ConnectionManager,
}

fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(MemorySecrets::default());
    let manager = ConnectionManager::new(dir.path(), secrets.clone());
    Fixture {
        dir,
        secrets,
        manager,
    }
}

/// A way to break a connection, and the field the error should name.
type Case = (fn(&mut ConnectionConfig), &'static str);

fn config(name: &str) -> ConnectionConfig {
    ConnectionConfig {
        id: String::new(),
        name: name.into(),
        host: "localhost".into(),
        port: 5432,
        user: "alice".into(),
        database: "shop".into(),
        ssl_mode: SslMode::Prefer,
        color: ColorTag::None,
        group: None,
        safe_mode: SafeMode::Off,
        statement_timeout_ms: None,
        has_password: false,
        ssh: None,
        ssl_files: None,
    }
}

fn set(value: &str) -> PasswordChange {
    PasswordChange::Set {
        value: value.into(),
    }
}

#[tokio::test]
async fn creates_a_connection_with_an_id_and_lists_it() {
    let f = fixture();
    assert!(f.manager.list().unwrap().is_empty());

    let saved = f
        .manager
        .save(config("Local"), PasswordChange::Keep)
        .await
        .unwrap();
    assert!(!saved.id.is_empty());

    let listed = f.manager.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, saved.id);
    assert_eq!(listed[0].name, "Local");
}

#[tokio::test]
async fn the_password_goes_to_the_secret_store_and_never_to_disk() {
    let f = fixture();
    let saved = f
        .manager
        .save(config("Prod"), set("hunter2-very-secret"))
        .await
        .unwrap();

    assert!(saved.has_password);
    assert_eq!(
        f.secrets.get(&saved.id).unwrap().as_deref(),
        Some("hunter2-very-secret")
    );
    assert_eq!(
        f.manager.password(&saved.id).await.unwrap().as_deref(),
        Some("hunter2-very-secret")
    );

    let on_disk = fs::read_to_string(f.dir.path().join(FILE_NAME)).unwrap();
    assert!(
        !on_disk.contains("hunter2"),
        "password leaked into {on_disk}"
    );
    assert!(on_disk.contains("\"hasPassword\": true"));
}

#[tokio::test]
async fn keep_set_and_clear_change_the_saved_password() {
    let f = fixture();
    let saved = f.manager.save(config("A"), set("one")).await.unwrap();

    // Keep: editing other fields leaves the password alone.
    let mut edited = saved.clone();
    edited.host = "db.internal".into();
    let kept = f.manager.save(edited, PasswordChange::Keep).await.unwrap();
    assert!(kept.has_password);
    assert_eq!(kept.host, "db.internal");
    assert_eq!(f.secrets.get(&saved.id).unwrap().as_deref(), Some("one"));

    // Set: replace it.
    f.manager.save(kept.clone(), set("two")).await.unwrap();
    assert_eq!(f.secrets.get(&saved.id).unwrap().as_deref(), Some("two"));

    // Clear: remove it.
    let cleared = f.manager.save(kept, PasswordChange::Clear).await.unwrap();
    assert!(!cleared.has_password);
    assert_eq!(f.secrets.get(&saved.id).unwrap(), None);
    assert_eq!(f.manager.password(&saved.id).await.unwrap(), None);
}

#[tokio::test]
async fn an_empty_password_is_rejected() {
    let f = fixture();
    let err = f.manager.save(config("A"), set("")).await.unwrap_err();
    assert_eq!(err.code(), "VALIDATION");
    assert!(f.manager.list().unwrap().is_empty());
}

#[tokio::test]
async fn validates_and_normalizes_input() {
    let f = fixture();

    let cases: [Case; 4] = [
        (|c| c.host = "  ".into(), "the host"),
        (|c| c.port = 0, "port"),
        (|c| c.user = String::new(), "the user"),
        (|c| c.database = " ".into(), "the database"),
    ];
    for (mutate, expected) in cases {
        let mut bad = config("X");
        mutate(&mut bad);
        let err = f.manager.save(bad, PasswordChange::Keep).await.unwrap_err();
        assert_eq!(err.code(), "VALIDATION");
        assert!(err.message().contains(expected), "{}", err.message());
    }

    let mut messy = config("   ");
    messy.host = "  db.example.com ".into();
    messy.group = Some("   ".into());
    let saved = f.manager.save(messy, PasswordChange::Keep).await.unwrap();
    assert_eq!(saved.host, "db.example.com");
    assert_eq!(
        saved.name, "shop @ db.example.com",
        "blank name gets a default"
    );
    assert_eq!(saved.group, None, "blank group means no group");
}

#[tokio::test]
async fn updating_an_unknown_id_fails() {
    let f = fixture();
    let mut c = config("Ghost");
    c.id = "does-not-exist".into();
    let err = f.manager.save(c, PasswordChange::Keep).await.unwrap_err();
    assert_eq!(err.code(), "CONNECTION_NOT_FOUND");
}

#[tokio::test]
async fn delete_removes_the_connection_and_its_password() {
    let f = fixture();
    let keep = f.manager.save(config("Keep"), set("k")).await.unwrap();
    let gone = f.manager.save(config("Gone"), set("g")).await.unwrap();

    f.manager.delete(&gone.id).await.unwrap();

    let listed = f.manager.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, keep.id);
    assert_eq!(f.secrets.get(&gone.id).unwrap(), None);
    assert_eq!(f.secrets.get(&keep.id).unwrap().as_deref(), Some("k"));

    let err = f.manager.delete(&gone.id).await.unwrap_err();
    assert_eq!(err.code(), "CONNECTION_NOT_FOUND");
}

#[tokio::test]
async fn duplicate_copies_settings_and_password_with_a_unique_name() {
    let f = fixture();
    let mut original = config("Prod");
    original.color = ColorTag::Red;
    original.group = Some("Work".into());
    let original = f.manager.save(original, set("pw")).await.unwrap();

    let copy1 = f.manager.duplicate(&original.id).await.unwrap();
    let copy2 = f.manager.duplicate(&original.id).await.unwrap();

    assert_ne!(copy1.id, original.id);
    assert_eq!(copy1.name, "Prod copy");
    assert_eq!(copy2.name, "Prod copy 2");
    assert_eq!(copy1.color, ColorTag::Red);
    assert_eq!(copy1.group.as_deref(), Some("Work"));
    assert!(copy1.has_password);
    assert_eq!(f.secrets.get(&copy1.id).unwrap().as_deref(), Some("pw"));

    // The copies are independent: deleting one keeps the original's password.
    f.manager.delete(&copy1.id).await.unwrap();
    assert_eq!(f.secrets.get(&original.id).unwrap().as_deref(), Some("pw"));
    assert_eq!(f.manager.list().unwrap().len(), 2);
}

#[tokio::test]
async fn listing_does_not_touch_the_secret_store() {
    struct Forbidden;
    impl SecretStore for Forbidden {
        fn get(&self, _: &str) -> angkordb_lib::error::AppResult<Option<String>> {
            panic!("list/get must not read secrets");
        }
        fn set(&self, _: &str, _: &str) -> angkordb_lib::error::AppResult<()> {
            Ok(())
        }
        fn delete(&self, _: &str) -> angkordb_lib::error::AppResult<()> {
            Ok(())
        }
    }

    let dir = tempfile::tempdir().unwrap();
    let manager = ConnectionManager::new(dir.path(), Arc::new(Forbidden));
    let saved = manager.save(config("A"), set("pw")).await.unwrap();
    manager.list().unwrap();
    manager.get(&saved.id).unwrap();
    // ...and a connection without a saved password never asks the Keychain either.
    let none = manager
        .save(config("B"), PasswordChange::Keep)
        .await
        .unwrap();
    assert_eq!(manager.password(&none.id).await.unwrap(), None);
}

#[tokio::test]
async fn data_survives_a_restart() {
    let f = fixture();
    let saved = f
        .manager
        .save(config("Persisted"), set("pw"))
        .await
        .unwrap();

    let reopened = ConnectionManager::new(f.dir.path(), f.secrets.clone());
    let listed = reopened.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].name, "Persisted");
    assert_eq!(
        reopened.password(&saved.id).await.unwrap().as_deref(),
        Some("pw")
    );
}

#[tokio::test]
async fn a_corrupt_file_is_reported_and_left_untouched() {
    let f = fixture();
    let path = f.dir.path().join(FILE_NAME);
    fs::write(&path, "{ this is not json").unwrap();

    let err = f.manager.list().unwrap_err();
    assert_eq!(err.code(), "STORAGE");
    assert!(err.message().contains("Fix or delete"), "{}", err.message());

    // Saving must not overwrite the file the user may want to repair.
    let err = f
        .manager
        .save(config("New"), PasswordChange::Keep)
        .await
        .unwrap_err();
    assert_eq!(err.code(), "STORAGE");
    assert_eq!(fs::read_to_string(&path).unwrap(), "{ this is not json");
}

#[tokio::test]
async fn a_file_from_a_newer_version_is_not_overwritten() {
    let f = fixture();
    let path = f.dir.path().join(FILE_NAME);
    fs::write(&path, r#"{"version": 99, "connections": []}"#).unwrap();

    let err = f
        .manager
        .save(config("New"), PasswordChange::Keep)
        .await
        .unwrap_err();
    assert_eq!(err.code(), "STORAGE");
    assert!(err.message().contains("newer version"));
}

#[tokio::test]
async fn test_resolution_uses_the_saved_password_only_when_asked() {
    let f = fixture();
    let saved = f.manager.save(config("A"), set("saved-pw")).await.unwrap();

    // Editing a saved connection and pressing Test with the password box empty → Keep.
    let (_, pw) = f
        .manager
        .resolve_for_test(saved.clone(), PasswordChange::Keep)
        .await
        .unwrap();
    assert_eq!(pw.as_deref(), Some("saved-pw"));

    // A password typed in the form wins; Clear means none.
    let (_, pw) = f
        .manager
        .resolve_for_test(saved.clone(), set("typed"))
        .await
        .unwrap();
    assert_eq!(pw.as_deref(), Some("typed"));
    let (_, pw) = f
        .manager
        .resolve_for_test(saved, PasswordChange::Clear)
        .await
        .unwrap();
    assert_eq!(pw, None);

    // A brand-new, unsaved connection has no saved password.
    let (_, pw) = f
        .manager
        .resolve_for_test(config("New"), PasswordChange::Keep)
        .await
        .unwrap();
    assert_eq!(pw, None);

    // Nothing was saved by testing.
    assert_eq!(f.manager.list().unwrap().len(), 1);
}

#[test]
fn password_change_debug_hides_the_value() {
    let shown = format!("{:?}", set("top-secret"));
    assert!(!shown.contains("top-secret"));
}

#[test]
fn connections_saved_before_the_statement_timeout_existed_still_load() {
    let old = r#"{"id":"1","name":"Old","host":"h","port":5432,"user":"u","database":"d",
        "sslMode":"prefer","color":"none","group":null,"safeMode":"off","hasPassword":false}"#;
    let config: ConnectionConfig = serde_json::from_str(old).unwrap();
    assert_eq!(config.statement_timeout_ms, None);

    let with: ConnectionConfig = serde_json::from_str(&old.replace(
        r#""hasPassword":false"#,
        r#""statementTimeoutMs":5000,"hasPassword":false"#,
    ))
    .unwrap();
    assert_eq!(with.statement_timeout_ms, Some(5000));
}

// ---- SSH tunnel settings (ANG-43) ------------------------------------------------------------

fn with_ssh(name: &str, auth: SshAuth) -> ConnectionConfig {
    ConnectionConfig {
        ssh: Some(SshConfig {
            host: " bastion.example.com ".into(),
            port: 22,
            user: " deploy ".into(),
            auth,
            has_secret: true, // ignored: the backend decides
            jump: None,
        }),
        ..config(name)
    }
}

#[tokio::test]
async fn the_ssh_secret_lives_in_the_keychain_under_its_own_account_and_never_in_the_file() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_ssh(
            with_ssh("Prod", SshAuth::Password),
            PasswordChange::Keep,
            set("s3cret"),
        )
        .await
        .unwrap();
    let ssh = saved.ssh.as_ref().unwrap();
    assert_eq!(
        (ssh.host.as_str(), ssh.user.as_str()),
        ("bastion.example.com", "deploy")
    );
    assert!(ssh.has_secret);
    assert_eq!(
        f.secrets
            .get(&format!("{}:ssh", saved.id))
            .unwrap()
            .as_deref(),
        Some("s3cret")
    );
    // The database password is a different secret.
    assert_eq!(f.secrets.get(&saved.id).unwrap(), None);
    assert_eq!(
        f.manager.ssh_secret(&saved.id).await.unwrap().as_deref(),
        Some("s3cret")
    );
    let file = fs::read_to_string(f.dir.path().join(FILE_NAME)).unwrap();
    assert!(!file.contains("s3cret"), "{file}");
    assert!(file.contains("bastion.example.com"));

    // Keep leaves it, Clear removes it.
    let kept = f
        .manager
        .save_with_ssh(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_ssh("Prod", SshAuth::Password)
            },
            PasswordChange::Keep,
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert!(kept.ssh.as_ref().unwrap().has_secret);
    let cleared = f
        .manager
        .save_with_ssh(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_ssh("Prod", SshAuth::Password)
            },
            PasswordChange::Keep,
            PasswordChange::Clear,
        )
        .await
        .unwrap();
    assert!(!cleared.ssh.as_ref().unwrap().has_secret);
    assert_eq!(f.secrets.get(&format!("{}:ssh", saved.id)).unwrap(), None);
    assert_eq!(f.manager.ssh_secret(&saved.id).await.unwrap(), None);
}

#[tokio::test]
async fn switching_to_the_agent_or_removing_the_tunnel_removes_the_secret() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_ssh(
            with_ssh("Prod", SshAuth::Password),
            PasswordChange::Keep,
            set("s3cret"),
        )
        .await
        .unwrap();
    let account = format!("{}:ssh", saved.id);

    let agent = f
        .manager
        .save_with_ssh(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_ssh("Prod", SshAuth::Agent)
            },
            PasswordChange::Keep,
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert!(!agent.ssh.as_ref().unwrap().has_secret);
    assert_eq!(f.secrets.get(&account).unwrap(), None);

    // And again with a secret, then no tunnel at all.
    f.manager
        .save_with_ssh(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_ssh("Prod", SshAuth::Password)
            },
            PasswordChange::Keep,
            set("again"),
        )
        .await
        .unwrap();
    assert!(f.secrets.get(&account).unwrap().is_some());
    let direct = f
        .manager
        .save_with_ssh(
            ConnectionConfig {
                id: saved.id.clone(),
                ..config("Prod")
            },
            PasswordChange::Keep,
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert!(direct.ssh.is_none());
    assert_eq!(f.secrets.get(&account).unwrap(), None);
}

#[tokio::test]
async fn an_ssh_secret_is_copied_with_a_duplicate_and_deleted_with_its_connection() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_ssh(
            with_ssh(
                "Prod",
                SshAuth::PrivateKey {
                    path: " ~/.ssh/id_ed25519 ".into(),
                },
            ),
            PasswordChange::Keep,
            set("passphrase"),
        )
        .await
        .unwrap();
    assert_eq!(
        saved.ssh.as_ref().unwrap().auth,
        SshAuth::PrivateKey {
            path: "~/.ssh/id_ed25519".into()
        }
    );
    let copy = f.manager.duplicate(&saved.id).await.unwrap();
    assert!(copy.ssh.as_ref().unwrap().has_secret);
    assert_eq!(
        f.secrets
            .get(&format!("{}:ssh", copy.id))
            .unwrap()
            .as_deref(),
        Some("passphrase")
    );

    f.manager.delete(&saved.id).await.unwrap();
    assert_eq!(f.secrets.get(&format!("{}:ssh", saved.id)).unwrap(), None);
    assert!(
        f.secrets
            .get(&format!("{}:ssh", copy.id))
            .unwrap()
            .is_some()
    );
}

#[tokio::test]
async fn ssh_settings_are_checked() {
    let f = fixture();
    type Break = (fn(&mut SshConfig), &'static str);
    let cases: [Break; 4] = [
        (|s| s.host = "  ".into(), "SSH host"),
        (|s| s.port = 0, "SSH port"),
        (|s| s.user = "".into(), "SSH user"),
        (
            |s| s.auth = SshAuth::PrivateKey { path: " ".into() },
            "private key",
        ),
    ];
    for (break_it, expected) in cases {
        let mut config = with_ssh("Bad", SshAuth::Password);
        break_it(config.ssh.as_mut().unwrap());
        let error = f
            .manager
            .save(config, PasswordChange::Keep)
            .await
            .unwrap_err();
        assert!(
            error.message().contains(expected),
            "{expected}: {}",
            error.message()
        );
    }
    let empty = f
        .manager
        .save_with_ssh(
            with_ssh("Bad", SshAuth::Password),
            PasswordChange::Keep,
            set(""),
        )
        .await
        .unwrap_err();
    assert!(empty.message().contains("SSH password is empty"));
    assert!(f.manager.list().unwrap().is_empty());
}

#[tokio::test]
async fn a_connection_file_from_before_ssh_still_loads() {
    let f = fixture();
    fs::write(
        f.dir.path().join(FILE_NAME),
        r#"{ "version": 1, "connections": [ { "id": "1", "name": "Old", "host": "h", "port": 5432,
            "user": "u", "database": "d", "sslMode": "prefer", "color": "none", "group": null,
            "safeMode": "off", "hasPassword": false } ] }"#,
    )
    .unwrap();
    let listed = f.manager.list().unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].ssh.is_none());
}

#[tokio::test]
async fn testing_a_form_resolves_the_ssh_secret_like_the_password() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_ssh(
            with_ssh("Prod", SshAuth::Password),
            PasswordChange::Keep,
            set("saved-secret"),
        )
        .await
        .unwrap();
    let resolve = |ssh: PasswordChange, id: &str| {
        let config = ConnectionConfig {
            id: id.into(),
            ..with_ssh("Prod", SshAuth::Password)
        };
        let manager = &f.manager;
        async move {
            manager
                .resolve_for_test_with_ssh(config, PasswordChange::Keep, ssh)
                .await
                .unwrap()
                .2
        }
    };
    assert_eq!(
        resolve(PasswordChange::Keep, &saved.id).await.as_deref(),
        Some("saved-secret")
    );
    assert_eq!(
        resolve(set("typed"), &saved.id).await.as_deref(),
        Some("typed")
    );
    assert_eq!(resolve(PasswordChange::Clear, &saved.id).await, None);
    assert_eq!(resolve(PasswordChange::Keep, "").await, None); // an unsaved form
}

// ---- TLS certificate files (ANG-44) ----------------------------------------------------------

fn with_files(name: &str, files: SslFiles) -> ConnectionConfig {
    ConnectionConfig {
        ssl_mode: SslMode::VerifyFull,
        ssl_files: Some(files),
        ..config(name)
    }
}

fn pair() -> SslFiles {
    SslFiles {
        root_cert: Some(" /certs/ca.crt ".into()),
        client_cert: Some("/certs/client.crt".into()),
        client_key: Some("/certs/client.key".into()),
        has_key_secret: true, // ignored: the backend decides
    }
}

#[tokio::test]
async fn the_client_key_passphrase_lives_in_the_keychain_under_its_own_account() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_secrets(
            with_files("Managed", pair()),
            PasswordChange::Keep,
            PasswordChange::Keep,
            set("key-passphrase"),
        )
        .await
        .unwrap();
    let files = saved.ssl_files.as_ref().unwrap();
    assert_eq!(files.root_cert.as_deref(), Some("/certs/ca.crt")); // trimmed
    assert!(files.has_key_secret);
    let account = format!("{}:sslkey", saved.id);
    assert_eq!(
        f.secrets.get(&account).unwrap().as_deref(),
        Some("key-passphrase")
    );
    assert_eq!(
        f.manager
            .ssl_key_secret(&saved.id)
            .await
            .unwrap()
            .as_deref(),
        Some("key-passphrase")
    );
    let file = fs::read_to_string(f.dir.path().join(FILE_NAME)).unwrap();
    assert!(!file.contains("key-passphrase"), "{file}");
    assert!(file.contains("/certs/client.key"));

    // Keep leaves it; Clear removes it.
    let again = |change: PasswordChange| {
        let config = ConnectionConfig {
            id: saved.id.clone(),
            ..with_files("Managed", pair())
        };
        let manager = &f.manager;
        async move {
            manager
                .save_with_secrets(config, PasswordChange::Keep, PasswordChange::Keep, change)
                .await
                .unwrap()
        }
    };
    assert!(
        again(PasswordChange::Keep)
            .await
            .ssl_files
            .unwrap()
            .has_key_secret
    );
    assert!(
        !again(PasswordChange::Clear)
            .await
            .ssl_files
            .unwrap()
            .has_key_secret
    );
    assert_eq!(f.secrets.get(&account).unwrap(), None);
}

#[tokio::test]
async fn dropping_the_client_key_or_the_files_drops_the_passphrase() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_secrets(
            with_files("Managed", pair()),
            PasswordChange::Keep,
            PasswordChange::Keep,
            set("p"),
        )
        .await
        .unwrap();
    let account = format!("{}:sslkey", saved.id);

    // Only a root certificate left: no client key, so no passphrase for it.
    let root_only = f
        .manager
        .save_with_secrets(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_files(
                    "Managed",
                    SslFiles {
                        root_cert: Some("/certs/ca.crt".into()),
                        ..SslFiles::default()
                    },
                )
            },
            PasswordChange::Keep,
            PasswordChange::Keep,
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert!(!root_only.ssl_files.as_ref().unwrap().has_key_secret);
    assert_eq!(f.secrets.get(&account).unwrap(), None);

    // And with every path blank there are no files at all.
    let none = f
        .manager
        .save(
            ConnectionConfig {
                id: saved.id.clone(),
                ..with_files(
                    "Managed",
                    SslFiles {
                        root_cert: Some("  ".into()),
                        ..SslFiles::default()
                    },
                )
            },
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert_eq!(none.ssl_files, None);
}

#[tokio::test]
async fn the_passphrase_is_copied_with_a_duplicate_and_deleted_with_its_connection() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_secrets(
            with_files("Managed", pair()),
            PasswordChange::Keep,
            PasswordChange::Keep,
            set("p"),
        )
        .await
        .unwrap();
    let copy = f.manager.duplicate(&saved.id).await.unwrap();
    assert!(copy.ssl_files.as_ref().unwrap().has_key_secret);
    assert_eq!(
        f.secrets
            .get(&format!("{}:sslkey", copy.id))
            .unwrap()
            .as_deref(),
        Some("p")
    );
    f.manager.delete(&saved.id).await.unwrap();
    assert_eq!(
        f.secrets.get(&format!("{}:sslkey", saved.id)).unwrap(),
        None
    );
    assert!(
        f.secrets
            .get(&format!("{}:sslkey", copy.id))
            .unwrap()
            .is_some()
    );
}

#[tokio::test]
async fn a_client_certificate_and_its_key_go_together_and_an_empty_passphrase_is_refused() {
    let f = fixture();
    for files in [
        SslFiles {
            client_cert: Some("/c.crt".into()),
            ..SslFiles::default()
        },
        SslFiles {
            client_key: Some("/c.key".into()),
            ..SslFiles::default()
        },
    ] {
        let error = f
            .manager
            .save(with_files("Bad", files), PasswordChange::Keep)
            .await
            .unwrap_err();
        assert!(
            error.message().contains("go together"),
            "{}",
            error.message()
        );
    }
    let error = f
        .manager
        .save_with_secrets(
            with_files("Bad", pair()),
            PasswordChange::Keep,
            PasswordChange::Keep,
            set(""),
        )
        .await
        .unwrap_err();
    assert!(
        error.message().contains("passphrase is empty"),
        "{}",
        error.message()
    );
    assert!(f.manager.list().unwrap().is_empty());
}

#[tokio::test]
async fn testing_a_form_resolves_every_secret() {
    let f = fixture();
    let saved = f
        .manager
        .save_with_secrets(
            with_files("Managed", pair()),
            set("db-password"),
            PasswordChange::Keep,
            set("saved-passphrase"),
        )
        .await
        .unwrap();
    let form = || ConnectionConfig {
        id: saved.id.clone(),
        ..with_files("Managed", pair())
    };
    let (_, kept) = f
        .manager
        .resolve_for_test_all(
            form(),
            PasswordChange::Keep,
            PasswordChange::Keep,
            PasswordChange::Keep,
        )
        .await
        .unwrap();
    assert_eq!(kept.password.as_deref(), Some("db-password"));
    assert_eq!(kept.ssl_key.as_deref(), Some("saved-passphrase"));
    let (_, typed) = f
        .manager
        .resolve_for_test_all(
            form(),
            PasswordChange::Keep,
            PasswordChange::Keep,
            set("typed"),
        )
        .await
        .unwrap();
    assert_eq!(typed.ssl_key.as_deref(), Some("typed"));
    let (_, cleared) = f
        .manager
        .resolve_for_test_all(
            form(),
            PasswordChange::Keep,
            PasswordChange::Keep,
            PasswordChange::Clear,
        )
        .await
        .unwrap();
    assert_eq!(cleared.ssl_key, None);
}
