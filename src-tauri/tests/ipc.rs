//! The real command handlers, called through Tauri's IPC layer (mock runtime), with the same
//! JSON the TypeScript side sends. Proves argument names, serde shapes and error JSON match.

mod common;

use std::net::{SocketAddr, TcpStream};
use std::sync::Arc;
use std::time::Duration;

use angkordb_lib::specta_builder;
use angkordb_lib::state::AppState;
use angkordb_lib::storage::ConnectionManager;
use angkordb_lib::storage::secrets::{MemorySecrets, SecretStore};
use base64::Engine as _;
use serde_json::{Value, json};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponseBody};
use tauri::test::{
    INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow, WebviewWindowBuilder};
use tempfile::TempDir;

struct Ipc {
    webview: WebviewWindow<MockRuntime>,
    secrets: Arc<MemorySecrets>,
    // Kept alive for the duration of the test.
    _app: App<MockRuntime>,
    _dir: TempDir,
}

fn setup() -> Ipc {
    let dir = tempfile::tempdir().unwrap();
    let secrets = Arc::new(MemorySecrets::default());
    // Host keys go to a file of their own: never the real ~/.ssh/known_hosts.
    let state = AppState::new(ConnectionManager::new(dir.path(), secrets.clone()))
        .with_known_hosts(dir.path().join("known_hosts"));

    let app = mock_builder()
        .manage(state)
        .invoke_handler(specta_builder::<MockRuntime>().invoke_handler())
        .build(mock_context(noop_assets()))
        .unwrap();
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    Ipc {
        webview,
        secrets,
        _app: app,
        _dir: dir,
    }
}

impl Ipc {
    /// Call a command the way `invoke()` does: JSON arguments in, JSON result or error out.
    fn call(&self, cmd: &str, args: Value) -> Result<Value, Value> {
        call(&self.webview, cmd, args)
    }
}

/// [`Ipc::call`] with only the window, which other threads can have too.
fn call(webview: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> Result<Value, Value> {
    let request = InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        // Where the app's own page is: on Windows and Android under http.
        url: if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        }
        .parse()
        .unwrap(),
        body: InvokeBody::Json(args),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    };
    get_ipc_response(webview, request).map(|body| match body {
        InvokeResponseBody::Json(text) => serde_json::from_str(&text).unwrap(),
        InvokeResponseBody::Raw(_) => panic!("expected a JSON response"),
    })
}
/// What the form sends for a connection (see `ConnectionConfig` in src/bindings.ts).
fn config(name: &str, host: &str, port: u16) -> Value {
    json!({
        "id": "", "name": name, "host": host, "port": port, "user": "alice", "database": "shop",
        "sslMode": "prefer", "color": "green", "group": null, "safeMode": "off",
        "hasPassword": false
    })
}

#[test]
fn save_and_list_round_trip_with_camel_case_fields() {
    let ipc = setup();
    assert_eq!(ipc.call("list_connections", json!({})).unwrap(), json!([]));

    let saved = ipc
        .call(
            "save_connection",
            json!({
                "config": config("Local", "localhost", 5432),
                "password": { "kind": "set", "value": "hunter2" }
            }),
        )
        .unwrap();

    let id = saved["id"].as_str().unwrap();
    assert!(!id.is_empty());
    assert_eq!(saved["name"], "Local");
    assert_eq!(saved["sslMode"], "prefer");
    assert_eq!(saved["safeMode"], "off");
    assert_eq!(saved["hasPassword"], true);
    assert_eq!(ipc.secrets.get(id).unwrap().as_deref(), Some("hunter2"));

    let listed = ipc.call("list_connections", json!({})).unwrap();
    assert_eq!(listed, json!([saved]));
    assert!(
        !listed.to_string().contains("hunter2"),
        "password in a list response"
    );
}

#[test]
fn the_three_password_changes_are_understood() {
    let ipc = setup();
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": config("A", "h", 5432), "password": { "kind": "set", "value": "one" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap().to_owned();

    let keep = ipc
        .call(
            "save_connection",
            json!({ "config": saved, "password": { "kind": "keep" } }),
        )
        .unwrap();
    assert_eq!(keep["hasPassword"], true);

    let cleared = ipc
        .call(
            "save_connection",
            json!({ "config": keep, "password": { "kind": "clear" } }),
        )
        .unwrap();
    assert_eq!(cleared["hasPassword"], false);
    assert_eq!(ipc.secrets.get(&id).unwrap(), None);
}

#[test]
fn errors_arrive_as_code_message_and_postgres_fields() {
    let ipc = setup();

    let err = ipc
        .call(
            "save_connection",
            json!({ "config": config("X", "", 5432), "password": { "kind": "keep" } }),
        )
        .unwrap_err();
    assert_eq!(
        err,
        json!({
            "code": "VALIDATION", "message": "Enter the host.",
            "pgCode": null, "detail": null, "hint": null, "position": null, "place": null
        })
    );

    let err = ipc
        .call("connect_connection", json!({ "id": "nope" }))
        .unwrap_err();
    assert_eq!(err["code"], "CONNECTION_NOT_FOUND");
}

#[test]
fn duplicate_and_delete_work_through_ipc() {
    let ipc = setup();
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": config("Prod", "h", 5432), "password": { "kind": "set", "value": "pw" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();

    let copy = ipc
        .call("duplicate_connection", json!({ "id": id }))
        .unwrap();
    assert_eq!(copy["name"], "Prod copy");
    assert_eq!(copy["hasPassword"], true);
    let copy_id = copy["id"].as_str().unwrap();
    assert_eq!(ipc.secrets.get(copy_id).unwrap().as_deref(), Some("pw"));

    assert_eq!(
        ipc.call("delete_connection", json!({ "id": copy_id }))
            .unwrap(),
        Value::Null
    );
    assert_eq!(ipc.secrets.get(copy_id).unwrap(), None);
    assert_eq!(
        ipc.call("list_connections", json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn parse_connection_url_fills_the_form_fields() {
    let ipc = setup();
    let parsed = ipc
        .call(
            "parse_connection_url",
            json!({ "url": "postgres://alice:p%40ss@db.example.com:6543/shop?sslmode=verify-full" }),
        )
        .unwrap();
    assert_eq!(
        parsed,
        json!({
            "name": "shop @ db.example.com", "host": "db.example.com", "port": 6543,
            "user": "alice", "password": "p@ss", "database": "shop", "sslMode": "verify-full"
        })
    );

    // A psql command and a line of an env file work as well.
    for text in [
        "PGPASSWORD=p@ss psql -h db.example.com -p 6543 -U alice shop",
        "DATABASE_URL=\"postgres://alice:p%40ss@db.example.com:6543/shop\"",
    ] {
        let parsed = ipc
            .call("parse_connection_url", json!({ "url": text }))
            .unwrap();
        assert_eq!(parsed["name"], "shop @ db.example.com");
        assert_eq!(parsed["password"], "p@ss");
        assert_eq!(parsed["port"], 6543);
    }

    let err = ipc
        .call("parse_connection_url", json!({ "url": "mysql://x@y/z" }))
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
}

#[test]
fn the_display_settings_of_macos_are_told() {
    let ipc = setup();
    let options = ipc.call("display_options", json!({})).unwrap();
    // What they are depends on the computer.
    for key in ["reduceMotion", "reduceTransparency", "increaseContrast"] {
        assert!(options[key].is_boolean(), "{key}");
    }
    if cfg!(target_os = "macos") {
        let accent = options["accentColor"].as_str().unwrap();
        assert!(accent.len() == 7 && accent.starts_with('#'), "{accent}");
    }
}

#[test]
fn local_servers_are_listed_by_port() {
    let ipc = setup();
    let found = ipc.call("find_local_servers", json!({})).unwrap();
    // Which ones there are depends on the computer.
    for server in found.as_array().unwrap() {
        assert!((5432..=5439).contains(&server["port"].as_u64().unwrap()));
        assert!(server["user"].is_string());
    }
}

#[test]
fn test_connection_reports_an_unreachable_server_without_saving() {
    let ipc = setup();
    let test = ipc
        .call(
            "test_connection",
            json!({ "config": config("T", "127.0.0.1", 1), "password": { "kind": "keep" } }),
        )
        .unwrap();
    assert_eq!(test["info"], Value::Null);
    let error = &test["failure"]["error"];
    assert_eq!(error["code"], "CONNECTION");
    assert!(
        error["message"].as_str().unwrap().contains("refused"),
        "{test}"
    );
    assert_eq!(ipc.call("list_connections", json!({})).unwrap(), json!([]));
}

/// What a test says: every stage with how it went, the field to look at, and the advice.
fn outcome(test: &Value) -> (Vec<(String, String)>, String, String) {
    let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
    let steps = test["steps"].as_array().unwrap();
    (
        steps
            .iter()
            .map(|s| (text(&s["stage"]), text(&s["status"])))
            .collect(),
        text(&test["failure"]["field"]),
        format!(
            "{} {}",
            text(&test["failure"]["cause"]),
            text(&test["failure"]["advice"])
        ),
    )
}

fn stages(steps: &[(&str, &str)]) -> Vec<(String, String)> {
    steps
        .iter()
        .map(|(stage, status)| ((*stage).to_owned(), (*status).to_owned()))
        .collect()
}

#[test]
fn a_test_names_a_host_that_does_not_exist_and_a_closed_port() {
    let ipc = setup();
    let test = |form: Value| {
        ipc.call(
            "test_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "s3cret-pass" } }),
        )
        .unwrap()
    };

    // `.invalid` is reserved: no name server ever knows it.
    let nowhere = test(config("T", "db.invalid", 5432));
    let (steps, field, said) = outcome(&nowhere);
    assert_eq!(
        steps[..2],
        stages(&[("host", "failed"), ("port", "notRun")])[..],
        "{nowhere}"
    );
    assert_eq!(field, "host");
    assert!(said.contains("no server called db.invalid"), "{said}");

    // An address has no name to look up, so that stage is not there.
    let closed = test(config("T", "127.0.0.1", 1));
    let (steps, field, said) = outcome(&closed);
    assert_eq!(steps[0], stages(&[("port", "failed")])[0], "{closed}");
    assert_eq!(field, "port");
    assert!(said.contains("nothing listens on port 1"), "{said}");
    assert!(!format!("{nowhere}{closed}").contains("s3cret-pass"));
}

#[test]
fn a_test_says_what_does_not_answer_like_postgres() {
    // Says something else as soon as someone connects.
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            use std::io::Write;
            let _ = (&stream).write_all(b"220 mail.example.com ESMTP\r\n");
        }
    });
    let ipc = setup();
    let test = ipc
        .call(
            "test_connection",
            json!({ "config": config("T", "127.0.0.1", port), "password": { "kind": "keep" } }),
        )
        .unwrap();
    let (steps, field, said) = outcome(&test);
    assert_eq!(steps[0], stages(&[("port", "ok")])[0], "{test}");
    assert_eq!(field, "port");
    assert!(said.contains("does not answer like PostgreSQL"), "{said}");
}

#[test]
fn a_test_tells_a_wrong_password_a_missing_database_and_ssl_apart() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["sslMode"] = json!("disable");
    let test = |form: &Value, password: &str| {
        let found = ipc
            .call(
                "test_connection",
                json!({ "config": form, "password": { "kind": "set", "value": password } }),
            )
            .unwrap();
        assert!(!found.to_string().contains("s3cret-pass"), "{found}");
        found
    };

    // SSL is off, so it is not a stage.
    let password = test(&form, "s3cret-pass");
    assert_eq!(
        outcome(&password).0,
        stages(&[
            ("host", "ok"),
            ("port", "ok"),
            ("signIn", "failed"),
            ("database", "notRun")
        ])
    );
    assert_eq!(outcome(&password).1, "password");
    assert_eq!(password["failure"]["error"]["pgCode"], "28P01");

    let mut elsewhere = form.clone();
    elsewhere["database"] = json!("nope");
    let database = test(&elsewhere, "angkor");
    let (steps, field, said) = outcome(&database);
    assert_eq!(
        steps[2..],
        stages(&[("signIn", "ok"), ("database", "failed")])[..]
    );
    assert_eq!(field, "database");
    assert!(said.contains("no database called nope"), "{said}");

    // The dev database has no certificate.
    let mut encrypted = form.clone();
    encrypted["sslMode"] = json!("require");
    let ssl = test(&encrypted, "s3cret-pass");
    let (steps, field, said) = outcome(&ssl);
    assert_eq!(
        steps[2..],
        stages(&[
            ("ssl", "failed"),
            ("signIn", "notRun"),
            ("database", "notRun")
        ])[..],
        "{ssl}"
    );
    assert_eq!(field, "ssl");
    assert!(said.contains("does not offer SSL"), "{said}");

    // Prefer goes on without it, and says so.
    form["sslMode"] = json!("prefer");
    let plain = test(&form, "angkor");
    assert_eq!(plain["failure"], Value::Null);
    assert_eq!(plain["steps"][2]["note"], "not encrypted");
    assert!(outcome(&plain).0.iter().all(|(_, status)| status == "ok"));
}

/// The dev database, or `None` (test skipped) when it isn't running and isn't required.
fn dev_db_available() -> bool {
    let address: SocketAddr = "127.0.0.1:54329".parse().unwrap();
    if TcpStream::connect_timeout(&address, Duration::from_millis(500)).is_ok() {
        return true;
    }
    assert!(
        std::env::var("ANGKORDB_REQUIRE_DB").map_or(true, |v| v != "1"),
        "the dev database is required but not reachable"
    );
    eprintln!("SKIPPED: dev database not reachable. Run `npm run db:up`.");
    false
}

#[test]
fn test_connect_and_disconnect_against_the_dev_database() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");

    // Test with a typed password, nothing saved yet.
    let tested = ipc
        .call(
            "test_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let info = &tested["info"];
    assert!(common::is_server_version(
        info["serverVersion"].as_str().unwrap()
    ));
    assert!(info["latencyMs"].is_u64());
    assert_eq!(ipc.call("list_connections", json!({})).unwrap(), json!([]));

    // Wrong password: a Postgres error with its SQLSTATE.
    let refused = ipc
        .call(
            "test_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "wrong" } }),
        )
        .unwrap();
    assert_eq!(refused["failure"]["error"]["code"], "POSTGRES");
    assert_eq!(refused["failure"]["error"]["pgCode"], "28P01");

    // Save with the password, then open the saved connection: the Keychain-side lookup works.
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();

    let opened = ipc.call("connect_connection", json!({ "id": id })).unwrap();
    assert!(common::is_server_version(
        opened["serverVersion"].as_str().unwrap()
    ));
    assert_eq!(
        ipc.call("disconnect_connection", json!({ "id": id }))
            .unwrap(),
        Value::Null
    );

    // "Keep" while testing an edited saved connection uses the saved password.
    let again = ipc
        .call(
            "test_connection",
            json!({ "config": saved, "password": { "kind": "keep" } }),
        )
        .unwrap();
    assert!(again["info"]["serverVersion"].is_string());
}

#[test]
fn app_info_reports_name_and_version() {
    let ipc = setup();
    let info = ipc.call("app_info", json!({})).unwrap();
    assert_eq!(info["name"], "angkordb");
    assert_eq!(info["version"], env!("CARGO_PKG_VERSION"));
    // The commit the test binary was built from (the About window shows the same).
    let build = info["build"].as_str().unwrap();
    assert!(
        !build.is_empty() && build == env!("ANGKORDB_BUILD"),
        "{build}"
    );
}

/// The bundle version comes from tauri.conf.json, the crate version from Cargo.toml.
#[test]
fn tauri_conf_and_cargo_versions_match() {
    let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(
        conf["version"],
        env!("CARGO_PKG_VERSION"),
        "bump both together"
    );
}

#[test]
fn schema_commands_need_an_open_connection() {
    let ipc = setup();
    for (cmd, args) in [
        ("list_databases", json!({ "connectionId": "nope" })),
        (
            "list_schemas",
            json!({ "connectionId": "nope", "includeSystem": false }),
        ),
        (
            "list_objects",
            json!({ "connectionId": "nope", "schema": "public" }),
        ),
        (
            "describe_table",
            json!({ "connectionId": "nope", "schema": "public", "table": "t" }),
        ),
        (
            "switch_database",
            json!({ "connectionId": "nope", "database": "postgres" }),
        ),
        (
            "fetch_rows",
            json!({ "connectionId": "nope", "query": {
                "schema": "public", "table": "t", "limit": 10, "offset": 0,
                "sort": [], "filters": [], "rawWhere": null } }),
        ),
        (
            "count_rows",
            json!({ "connectionId": "nope", "schema": "public", "table": "t",
                    "filters": [], "rawWhere": null, "exact": false }),
        ),
        (
            "linked_names",
            json!({ "connectionId": "nope", "schema": "public", "table": "t",
                    "key": "id", "name": "name", "values": [] }),
        ),
        (
            "list_enum_values",
            json!({ "connectionId": "nope", "typeOid": 16400 }),
        ),
        (
            "preview_changes",
            json!({ "connectionId": "nope", "schema": "public", "table": "t",
                    "changes": { "updates": [], "inserts": [], "deletes": [] } }),
        ),
        (
            "apply_changes",
            json!({ "connectionId": "nope", "schema": "public", "table": "t",
                    "changes": { "updates": [], "inserts": [], "deletes": [] } }),
        ),
        (
            "list_incoming_foreign_keys",
            json!({ "connectionId": "nope", "schema": "public", "table": "users" }),
        ),
        ("completion_schema", json!({ "connectionId": "nope" })),
        (
            "schema_diagram",
            json!({ "connectionId": "nope", "schema": "public" }),
        ),
        (
            "generator_plan",
            json!({ "connectionId": "nope", "schema": "public", "table": "t" }),
        ),
        (
            "start_generate",
            json!({ "connectionId": "nope", "request": { "schema": "public", "table": "t",
                "columns": ["a"], "rows": [["1"]] } }),
        ),
        (
            "count_matching",
            json!({ "connectionId": "nope", "schema": "public", "table": "t",
                    "filters": [], "cap": 10 }),
        ),
        (
            "run_query",
            json!({ "connectionId": "nope", "tabId": "query:1", "sql": "SELECT 1" }),
        ),
        (
            "cancel_query",
            json!({ "connectionId": "nope", "tabId": "query:1" }),
        ),
        (
            "query_wait",
            json!({ "connectionId": "nope", "tabId": "query:1" }),
        ),
        (
            "commit_query_tab",
            json!({ "connectionId": "nope", "tabId": "query:1" }),
        ),
        (
            "rollback_query_tab",
            json!({ "connectionId": "nope", "tabId": "query:1" }),
        ),
        (
            "query_tab_transaction",
            json!({ "connectionId": "nope", "tabId": "query:1" }),
        ),
        ("database_options", json!({ "connectionId": "nope" })),
        ("list_activity", json!({ "connectionId": "nope" })),
        ("list_roles", json!({ "connectionId": "nope" })),
        ("connection_health", json!({ "connectionId": "nope" })),
        (
            "start_backup",
            json!({ "connectionId": "nope", "request": { "toolsDir": null, "database": null,
                "path": "/tmp/x.dump", "format": "custom", "schemaOnly": false, "dataOnly": false,
                "includeTables": [], "excludeTables": [], "compression": null, "noOwner": true } }),
        ),
        (
            "start_restore",
            json!({ "connectionId": "nope", "request": { "toolsDir": null, "path": "/tmp/x.dump",
                "target": { "kind": "new", "database": "x" }, "clean": false, "noOwner": true,
                "jobs": 1 } }),
        ),
        (
            "start_import",
            json!({ "connectionId": "nope", "request": { "path": "/tmp/x.csv",
                "format": { "kind": "json" }, "onError": "abort",
                "target": { "kind": "new", "schema": "public", "table": "t", "columns": [] } } }),
        ),
        (
            "start_export",
            json!({ "connectionId": "nope", "request": { "source": { "kind": "query", "sql": "SELECT 1", "name": null },
                    "format": { "kind": "markdown" }, "path": "/tmp/x.md" } }),
        ),
        (
            "start_value_search",
            json!({ "connectionId": "nope", "request": { "schema": "public", "value": "x",
                    "mode": "exact", "caseSensitive": false, "includeJson": false,
                    "tables": [], "tableTimeoutMs": null } }),
        ),
        (
            "start_data_compare",
            json!({ "connectionId": "nope", "request": {
                    "source": { "schema": "public", "table": "a" },
                    "target": { "connectionId": "nope", "schema": "public", "table": "b" },
                    "key": ["id"], "columns": [], "filter": "",
                    "maxRows": null, "pageSize": null, "maxDifferences": null } }),
        ),
        ("default_privileges", json!({ "connectionId": "nope" })),
        (
            "object_privileges",
            json!({ "connectionId": "nope",
                    "target": { "kind": "schema", "schema": "", "name": "public" } }),
        ),
        (
            "preview_privilege_changes",
            json!({ "connectionId": "nope", "changes": [] }),
        ),
        (
            "apply_privilege_changes",
            json!({ "connectionId": "nope", "changes": [] }),
        ),
        (
            "preview_role_operation",
            json!({ "connectionId": "nope", "operation": { "kind": "drop", "name": "x",
                    "reassignTo": null } }),
        ),
        (
            "apply_role_operation",
            json!({ "connectionId": "nope", "operation": { "kind": "drop", "name": "x",
                    "reassignTo": null } }),
        ),
        (
            "cancel_backend",
            json!({ "connectionId": "nope", "pid": 1 }),
        ),
        (
            "terminate_backend",
            json!({ "connectionId": "nope", "pid": 1 }),
        ),
        (
            "database_connections",
            json!({ "connectionId": "nope", "name": "x" }),
        ),
        (
            "object_definition",
            json!({ "connectionId": "nope", "kind": "function", "schema": "public",
                    "name": "f", "oid": 1 }),
        ),
        (
            "sequence_info",
            json!({ "connectionId": "nope", "schema": "public", "name": "s" }),
        ),
        (
            "preview_object_operation",
            json!({ "connectionId": "nope", "operation": { "kind": "truncate", "schema": "public",
                    "name": "t", "restartIdentity": false, "cascade": false } }),
        ),
        (
            "apply_object_operation",
            json!({ "connectionId": "nope", "operation": { "kind": "truncate", "schema": "public",
                    "name": "t", "restartIdentity": false, "cascade": false } }),
        ),
        (
            "preview_structure_changes",
            json!({ "connectionId": "nope", "schema": "public", "table": "t", "changes": [] }),
        ),
        (
            "apply_structure_changes",
            json!({ "connectionId": "nope", "schema": "public", "table": "t", "changes": [] }),
        ),
        (
            "apply_diagram_changes",
            json!({ "connectionId": "nope", "statements": [] }),
        ),
        (
            "apply_data_sync",
            json!({ "connectionId": "nope", "statements": [] }),
        ),
        (
            "table_structure",
            json!({ "connectionId": "nope", "schema": "public", "table": "users" }),
        ),
        (
            "table_health",
            json!({ "connectionId": "nope", "schema": "public", "table": "users" }),
        ),
        (
            "query_fields",
            json!({ "connectionId": "nope", "sql": "SELECT :a" }),
        ),
        (
            "column_statistics",
            json!({ "connectionId": "nope", "schema": "public", "table": "users", "column": "id" }),
        ),
        (
            "summarize_column",
            json!({ "connectionId": "nope", "tabId": "summary:1", "schema": "public",
                    "table": "users", "column": "id", "filters": [], "rawWhere": null }),
        ),
        (
            "explain_query",
            json!({ "connectionId": "nope", "tabId": "query:1", "sql": "SELECT 1", "analyze": false }),
        ),
    ] {
        let err = ipc.call(cmd, args).unwrap_err();
        assert_eq!(err["code"], "NOT_CONNECTED", "{cmd}: {err}");
        assert_eq!(
            err["message"],
            "Not connected. Connect again, then try once more."
        );
    }
}

#[test]
fn browse_the_dev_database_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let schemas = ipc
        .call(
            "list_schemas",
            json!({ "connectionId": id, "includeSystem": false }),
        )
        .unwrap();
    assert_eq!(
        schemas[0],
        json!({ "name": "public", "owner": "angkor", "isSystem": false })
    );

    let objects = ipc
        .call(
            "list_objects",
            json!({ "connectionId": id, "schema": "public" }),
        )
        .unwrap();
    let users = objects
        .as_array()
        .unwrap()
        .iter()
        .find(|o| o["name"] == "users")
        .expect("users is listed");
    assert_eq!(users["kind"], "table");
    assert_eq!(users["schema"], "public");
    assert_eq!(users["rowEstimate"], 205.0);
    assert!(users["oid"].is_u64());
    assert!(users["detail"].is_null());

    let table = ipc
        .call(
            "describe_table",
            json!({ "connectionId": id, "schema": "public", "table": "orders" }),
        )
        .unwrap();
    assert_eq!(
        table["identity"],
        json!({ "kind": "primaryKey", "columns": ["id"] })
    );
    let user_id = table["columns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "user_id")
        .unwrap();
    assert_eq!(user_id["typeName"], "bigint");
    assert_eq!(user_id["isPrimaryKey"], false);
    assert_eq!(user_id["nullable"], false);
    assert_eq!(user_id["foreignKeys"][0]["table"], "users");

    // What the cell editor sends for an enum column: the column's own type OID.
    let users = ipc
        .call(
            "describe_table",
            json!({ "connectionId": id, "schema": "public", "table": "users" }),
        )
        .unwrap();
    let status = users["columns"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "status")
        .unwrap();
    let labels = ipc
        .call(
            "list_enum_values",
            json!({ "connectionId": id, "typeOid": status["typeOid"] }),
        )
        .unwrap();
    assert_eq!(labels, json!(["active", "invited", "suspended"]));
    assert_eq!(
        ipc.call(
            "list_enum_values",
            json!({ "connectionId": id, "typeOid": user_id["typeOid"] }),
        )
        .unwrap(),
        json!([])
    );

    let err = ipc
        .call(
            "describe_table",
            json!({ "connectionId": id, "schema": "public", "table": "nope" }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "NOT_FOUND");

    // Switching database replaces the session: later calls run against the new database.
    let databases = ipc
        .call("list_databases", json!({ "connectionId": id }))
        .unwrap();
    assert!(
        databases
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["name"] == "postgres")
    );
    let switched = ipc
        .call(
            "switch_database",
            json!({ "connectionId": id, "database": "postgres" }),
        )
        .unwrap();
    assert!(switched["serverVersion"].is_string());
    let current = ipc
        .call("list_databases", json!({ "connectionId": id }))
        .unwrap();
    let current: Vec<_> = current
        .as_array()
        .unwrap()
        .iter()
        .filter(|d| d["isCurrent"] == true)
        .map(|d| d["name"].clone())
        .collect();
    assert_eq!(current, [json!("postgres")]);

    // Disconnecting closes it: schema commands report "not connected" again.
    ipc.call("disconnect_connection", json!({ "id": id }))
        .unwrap();
    let err = ipc
        .call(
            "list_schemas",
            json!({ "connectionId": id, "includeSystem": false }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "NOT_CONNECTED");
}

#[test]
fn fetch_and_count_rows_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    // Exactly what the grid will send: camelCase keys, operators as strings, `null` for none.
    let page = ipc
        .call(
            "fetch_rows",
            json!({ "connectionId": id, "query": {
                "schema": "public", "table": "short_codes", "limit": 2, "offset": 0,
                "sort": [{ "column": "code", "dir": "desc" }],
                "filters": [{ "column": "label", "op": "iLike", "values": ["%a%"] }],
                "rawWhere": null } }),
        )
        .unwrap();
    assert_eq!(
        page,
        json!({
            "columns": [
                { "name": "code", "typeOid": 1043, "typeName": "character varying(3)" },
                { "name": "label", "typeOid": 25, "typeName": "text" },
            ],
            "rows": [["USA", "United States"], ["TH", "Thailand"]],
            "identity": { "kind": "primaryKey", "columns": ["code"] },
            "ctids": [],
            "hasMore": true,
            "orderKey": [0],
        })
    );
    // The next rows, from the last one that is known.
    let next = ipc
        .call(
            "fetch_rows",
            json!({ "connectionId": id, "query": {
                "schema": "public", "table": "short_codes", "limit": 2, "offset": 0,
                "sort": [{ "column": "code", "dir": "desc" }],
                "filters": [{ "column": "label", "op": "iLike", "values": ["%a%"] }],
                "rawWhere": null,
                "anchor": { "side": "after", "values": ["USA"] } } }),
        )
        .unwrap();
    assert_eq!(next["rows"][0], json!(["TH", "Thailand"]));

    let diagram = ipc
        .call(
            "schema_diagram",
            json!({ "connectionId": id, "schema": "public" }),
        )
        .unwrap();
    assert_eq!(diagram["schema"], "public");
    assert_eq!(diagram["truncated"], false);
    let orders_key = diagram["foreignKeys"]
        .as_array()
        .unwrap()
        .iter()
        .find(|k| k["table"] == "orders" && k["targetTable"] == "users")
        .unwrap();
    assert_eq!(orders_key["columns"], json!(["user_id"]));
    assert_eq!(orders_key["targetColumns"], json!(["id"]));
    assert_eq!(orders_key["targetSchema"], "public");
    let users_table = diagram["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "users")
        .unwrap();
    assert_eq!(
        users_table["columns"][0],
        json!({ "name": "id", "typeName": "bigint", "nullable": false, "primaryKey": true, "unique": true })
    );

    let completion = ipc
        .call("completion_schema", json!({ "connectionId": id }))
        .unwrap();
    assert!(
        completion["searchPath"]
            .as_array()
            .unwrap()
            .contains(&json!("public"))
    );
    let users = completion["tables"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["name"] == "users")
        .unwrap();
    assert_eq!(users["kind"], "table");
    assert_eq!(
        users["columns"][0],
        json!({ "name": "id", "typeName": "bigint", "comment": null })
    );
    assert!(
        completion["foreignKeys"]
            .as_array()
            .unwrap()
            .iter()
            .any(|k| k["table"] == "orders" && k["targetTable"] == "users")
    );
    assert!(
        completion["functions"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["name"] == "greet")
    );

    let incoming = ipc
        .call(
            "list_incoming_foreign_keys",
            json!({ "connectionId": id, "schema": "public", "table": "users" }),
        )
        .unwrap();
    assert_eq!(
        incoming,
        json!([{ "constraint": "orders_user_id_fkey", "schema": "public", "table": "orders",
                 "columns": ["user_id"], "referencedColumns": ["id"] }])
    );
    let referencing = ipc
        .call(
            "count_matching",
            json!({ "connectionId": id, "schema": "public", "table": "orders",
                    "filters": [{ "column": "user_id", "op": "eq", "values": ["1"] }],
                    "cap": 2 }),
        )
        .unwrap();
    assert_eq!(referencing["capped"], json!(true));
    assert_eq!(referencing["count"], json!(2));
    assert_eq!(referencing["timedOut"], json!(false));

    // "Jump to a row" sends what was typed as a filter value: it is a parameter, never SQL.
    let hostile = ipc
        .call(
            "count_matching",
            json!({ "connectionId": id, "schema": "public", "table": "users",
                    "filters": [{ "column": "email", "op": "eq",
                                  "values": ["x' OR '1'='1'; DROP TABLE users; --"] }],
                    "cap": 2 }),
        )
        .unwrap();
    assert_eq!(hostile["count"], json!(0));

    let count = ipc
        .call(
            "count_rows",
            json!({ "connectionId": id, "schema": "public", "table": "short_codes",
                    "filters": [{ "column": "code", "op": "isNull", "values": [] }],
                    "rawWhere": null, "exact": false }),
        )
        .unwrap();
    assert_eq!(count, json!({ "count": 0.0, "exact": true }));

    let names = ipc
        .call(
            "linked_names",
            json!({ "connectionId": id, "schema": "public", "table": "short_codes",
                    "key": "code", "name": "label", "values": ["TH", "USA", "none"] }),
        )
        .unwrap();
    let mut names = names.as_array().unwrap().clone();
    names.sort_by_key(|pair| pair[0].as_str().map(str::to_owned));
    assert_eq!(
        names,
        [json!(["TH", "Thailand"]), json!(["USA", "United States"])]
    );

    // Errors keep their shape.
    let err = ipc
        .call(
            "fetch_rows",
            json!({ "connectionId": id, "query": {
                "schema": "public", "table": "short_codes", "limit": 10, "offset": 0,
                "sort": [], "rawWhere": null,
                "filters": [{ "column": "nope", "op": "eq", "values": ["1"] }] } }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
}

#[test]
fn statement_at_needs_no_connection() {
    let ipc = setup();
    let sql = "SELECT 'ក😀';\nSELECT 2;";
    // Cursor in the second statement. Offsets are UTF-16 units: 😀 counts twice.
    let range = ipc
        .call("statement_at", json!({ "sql": sql, "cursor": 18 }))
        .unwrap();
    assert_eq!(range, json!({ "start": 14, "end": 22 }));
    assert_eq!(
        ipc.call("statement_at", json!({ "sql": "-- nothing", "cursor": 0 }))
            .unwrap(),
        json!(null)
    );
    // Every statement, with where its code starts and where its `;` ends.
    assert_eq!(
        ipc.call("split_sql", json!({ "sql": "-- 😀\nSELECT 1 ;\nSELECT 2" }))
            .unwrap(),
        json!([
            { "start": 0, "code": 6, "end": 14, "terminatedEnd": 16 },
            { "start": 17, "code": 17, "end": 25, "terminatedEnd": 25 },
        ])
    );
    // Closing the tab of a connection that isn't open is not an error.
    assert_eq!(
        ipc.call(
            "close_query_tab",
            json!({ "connectionId": "nope", "tabId": "query:1" })
        )
        .unwrap(),
        json!(null)
    );
}

#[test]
fn classify_sql_needs_no_connection_and_reports_utf16_ranges() {
    let ipc = setup();
    let sql = "SELECT 'ក😀';\nDELETE FROM t;\nCREATE TABLE x (i int); SET default_transaction_read_only = off";
    assert_eq!(
        ipc.call("classify_sql", json!({ "sql": sql })).unwrap(),
        json!([
            { "range": { "start": 0, "end": 12 }, "kind": "read", "command": "SELECT", "unlocksWrites": false, "missingWhere": false },
            { "range": { "start": 14, "end": 27 }, "kind": "write", "command": "DELETE", "unlocksWrites": false, "missingWhere": true },
            { "range": { "start": 29, "end": 51 }, "kind": "schema", "command": "CREATE", "unlocksWrites": false, "missingWhere": false },
            { "range": { "start": 53, "end": 92 }, "kind": "read", "command": "SET", "unlocksWrites": true, "missingWhere": false },
        ])
    );
    assert_eq!(
        ipc.call("classify_sql", json!({ "sql": "  -- only a comment" }))
            .unwrap(),
        json!([])
    );
}

#[test]
fn estimate_writes_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let found = ipc
        .call(
            "estimate_writes",
            json!({ "connectionId": id, "tabId": "query:1",
                    "scripts": ["SELECT 1; DELETE FROM public.orders WHERE id = 1",
                                "UPDATE no_such_table SET a = 1"] }),
        )
        .unwrap();
    assert_eq!(found[0]["script"], 0);
    assert_eq!(found[0]["start"], 10);
    let rows = &found[0]["outcome"];
    assert_eq!(rows["kind"], "rows");
    assert_eq!(rows["targets"][0]["schema"], "public");
    assert_eq!(rows["targets"][0]["table"], "orders");
    assert_eq!(rows["targets"][0]["deletes"], true);
    assert_eq!(rows["targets"][0]["rows"], 1.0);
    assert_eq!(
        rows["cascades"],
        json!([{ "schema": "public", "table": "order_items" }])
    );
    assert_eq!(found[1]["script"], 1);
    assert_eq!(found[1]["outcome"]["kind"], "unknown");
    assert!(
        found[1]["outcome"]["reason"]
            .as_str()
            .unwrap()
            .contains("no_such_table")
    );
}

#[test]
fn run_query_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let run = ipc
        .call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:1",
                    "sql": "SELECT 1 AS one, true AS yes, NULL::text AS nothing; UPDATE public.short_codes SET label = label WHERE false; SELEC 3" }),
        )
        .unwrap();

    // The exact shape the editor reads.
    let statements = run["statements"].as_array().unwrap();
    assert_eq!(statements.len(), 3);
    assert!(run["durationMs"].is_u64());

    assert_eq!(statements[0]["range"], json!({ "start": 0, "end": 51 }));
    assert!(statements[0]["durationMs"].is_u64());
    assert_eq!(
        statements[0]["outcome"],
        json!({
            "kind": "rows",
            "columns": [
                { "name": "one", "typeOid": 23, "typeName": "int4" },
                { "name": "yes", "typeOid": 16, "typeName": "bool" },
                { "name": "nothing", "typeOid": 25, "typeName": "text" },
            ],
            "rows": [["1", "true", null]],
            "truncated": false,
        })
    );
    assert_eq!(
        statements[1]["outcome"],
        json!({ "kind": "command", "command": "UPDATE", "affected": 0 })
    );
    let failed = &statements[2]["outcome"];
    assert_eq!(failed["kind"], "error");
    assert_eq!(failed["error"]["code"], "POSTGRES");
    assert_eq!(failed["error"]["pgCode"], "42601");
    assert!(
        failed["error"]["message"]
            .as_str()
            .unwrap()
            .contains("syntax error")
    );
    assert!(failed["error"]["detail"].is_null());
    assert!(failed["offset"].is_u64());

    // Nothing is running on the tab, but it has a connection now.
    assert_eq!(
        ipc.call(
            "cancel_query",
            json!({ "connectionId": id, "tabId": "query:1" })
        )
        .unwrap(),
        json!(true)
    );
    assert_eq!(
        ipc.call(
            "cancel_query",
            json!({ "connectionId": id, "tabId": "never-ran" })
        )
        .unwrap(),
        json!(false)
    );
    ipc.call(
        "close_query_tab",
        json!({ "connectionId": id, "tabId": "query:1" }),
    )
    .unwrap();
    assert_eq!(
        ipc.call(
            "cancel_query",
            json!({ "connectionId": id, "tabId": "query:1" })
        )
        .unwrap(),
        json!(false)
    );
}

#[test]
fn a_query_that_waits_says_for_whom_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let wait = |tab: &str| {
        ipc.call("query_wait", json!({ "connectionId": id, "tabId": tab }))
            .unwrap()
    };
    // A lock of nobody else: other tests run at the same time.
    let lock = "SELECT pg_advisory_lock(206206)";
    let run = |tab: &str, sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": tab, "sql": sql }),
        )
        .unwrap()
    };

    assert_eq!(wait("never-ran"), json!(null));
    run("holds", lock);
    assert_eq!(wait("holds"), json!(null));

    // Gives up by itself, so that a failing test ends too.
    let args = json!({ "connectionId": id, "tabId": "waits",
                       "sql": format!("SET lock_timeout = '4s'; {lock}") });
    let window = ipc.webview.clone();
    let waiting = std::thread::spawn(move || call(&window, "run_query", args));
    let mut seen = json!(null);
    for _ in 0..60 {
        seen = wait("waits");
        if !seen.is_null() {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(seen["lock"], "ExclusiveLock on advisory", "{seen}");
    let blockers = seen["blockers"].as_array().unwrap();
    assert_eq!(blockers.len(), 1);
    assert_eq!(blockers[0]["tabId"], "holds");
    assert_eq!(blockers[0]["user"], "angkor");
    assert_eq!(blockers[0]["state"], "idle");
    assert!(blockers[0]["pid"].as_u64().unwrap() > 0);

    ipc.call(
        "cancel_query",
        json!({ "connectionId": id, "tabId": "waits" }),
    )
    .unwrap();
    let stopped = waiting.join().unwrap().unwrap();
    assert_eq!(
        stopped["statements"][1]["outcome"]["error"]["pgCode"],
        "57014"
    );
    assert_eq!(wait("waits"), json!(null));
    ipc.call(
        "close_query_tab",
        json!({ "connectionId": id, "tabId": "waits" }),
    )
    .unwrap();
    assert_eq!(wait("waits"), json!(null));
}

#[test]
fn transactions_of_a_query_tab_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let tab = json!({ "connectionId": id, "tabId": "tx:1" });
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "tx:1", "sql": sql }),
        )
        .unwrap()
    };

    // The exact shape the toolbar reads.
    assert_eq!(
        run("SELECT 1")["transaction"],
        json!({ "state": "idle", "lost": false })
    );
    assert_eq!(
        run("BEGIN")["transaction"],
        json!({ "state": "open", "lost": false })
    );
    assert_eq!(
        ipc.call("query_tab_transaction", tab.clone()).unwrap(),
        json!({ "state": "open", "lost": false })
    );
    assert_eq!(run("SELECT 1/0")["transaction"]["state"], json!("failed"));
    assert_eq!(
        ipc.call("rollback_query_tab", tab.clone()).unwrap(),
        json!({ "state": "idle", "lost": false })
    );

    run("BEGIN");
    assert_eq!(
        ipc.call("commit_query_tab", tab.clone()).unwrap(),
        json!({ "state": "idle", "lost": false })
    );
    ipc.call("close_query_tab", tab).unwrap();
}

#[test]
fn preview_and_apply_changes_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    ipc.call(
        "run_query",
        json!({ "connectionId": id, "tabId": "query:ipc", "sql":
            "DROP SCHEMA IF EXISTS ang23_ipc CASCADE; CREATE SCHEMA ang23_ipc; \
             CREATE TABLE ang23_ipc.t (id serial PRIMARY KEY, name text, n numeric); \
             INSERT INTO ang23_ipc.t (name, n) VALUES ('a', 1), ('b', 2);" }),
    )
    .unwrap();

    // Exactly what the UI sends: camelCase, tagged unions, `kind` for every variant.
    let changes = json!({
        "updates": [{
            "row": { "kind": "key", "columns": ["id"], "values": ["1"] },
            "values": { "name": { "kind": "value", "text": "A!" }, "n": { "kind": "null" } },
        }],
        "inserts": [{ "values": { "name": { "kind": "value", "text": "c" } } }],
        "deletes": [{ "kind": "key", "columns": ["id"], "values": ["2"] }],
    });
    let args = |changes: &serde_json::Value| json!({ "connectionId": id, "schema": "ang23_ipc", "table": "t", "changes": changes });

    let shown = ipc.call("preview_changes", args(&changes)).unwrap();
    assert_eq!(
        shown,
        json!(
            "BEGIN;\n\
             DELETE FROM \"ang23_ipc\".\"t\" WHERE \"id\" = '2';\n\
             UPDATE \"ang23_ipc\".\"t\" SET \"name\" = 'A!', \"n\" = NULL WHERE \"id\" = '1';\n\
             INSERT INTO \"ang23_ipc\".\"t\" (\"name\") VALUES ('c');\n\
             COMMIT;"
        )
    );

    let mut result = ipc.call("apply_changes", args(&changes)).unwrap();
    // What the UI needs to take the save back, and the question it asks before it does.
    let undo = result.as_object_mut().unwrap().remove("undo").unwrap();
    assert_eq!(undo["columns"], json!(["id", "name", "n"]));
    assert_eq!(undo["updated"][0]["before"], json!(["1", "a", "1"]));
    assert_eq!(undo["updated"][0]["after"], json!(["1", "A!", null]));
    assert_eq!(undo["deleted"][0]["before"], json!(["2", "b", "2"]));
    assert_eq!(undo["inserted"][0]["after"], json!(["3", "c", null]));
    let mut ask = args(&changes);
    let ask_map = ask.as_object_mut().unwrap();
    ask_map.remove("changes");
    ask_map.insert(
        "rows".into(),
        json!([undo["updated"][0]["row"], undo["deleted"][0]["row"]]),
    );
    assert_eq!(
        ipc.call("current_rows", ask).unwrap(),
        json!([["1", "A!", null], null])
    );
    assert_eq!(
        result,
        json!({ "updated": 1, "deleted": 1, "inserted": [["3", "c", null]] })
    );

    // A failure arrives as an error naming the change, with the Postgres details kept.
    let failing = json!({ "label": "main", "updates": [{
        "row": { "kind": "key", "columns": ["id"], "values": ["999"] },
        "values": { "name": { "kind": "value", "text": "x" } },
    }], "inserts": [], "deletes": [] });
    let err = ipc.call("apply_changes", args(&failing)).unwrap_err();
    assert_eq!(err["code"], "CHANGE_FAILED");
    assert_eq!(
        err["message"],
        "Change 1 of 1 (update row id = 999) failed: the row was changed or deleted since you loaded it. Reload to see it as it is now. Nothing was saved."
    );

    // The connection's safe mode is enforced by the backend, not only by the UI.
    let mut read_only = config("Locked", "localhost", 54329);
    read_only["user"] = json!("angkor");
    read_only["database"] = json!("angkordb_dev");
    read_only["safeMode"] = json!("read-only");
    let locked = ipc
        .call(
            "save_connection",
            json!({ "config": read_only, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let locked_id = locked["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": locked_id }))
        .unwrap();
    let err = ipc
        .call(
            "apply_changes",
            json!({ "connectionId": locked_id, "schema": "ang23_ipc", "table": "t",
                    "changes": changes }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert_eq!(err["message"], "This connection is read-only (safe mode).");

    ipc.call(
        "run_query",
        json!({ "connectionId": id, "tabId": "query:ipc", "sql": "DROP SCHEMA ang23_ipc CASCADE" }),
    )
    .unwrap();
}

/// The connection is open while its safe mode changes, and has a query tab of its own.
#[test]
fn the_home_screen_asks_for_tables_and_health() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let tables = ipc
        .call("database_tables", json!({ "connectionId": id, "limit": 3 }))
        .unwrap();
    assert!(tables["count"].as_u64().unwrap() > 3, "{tables}");
    assert_eq!(tables["largest"].as_array().unwrap().len(), 3);
    assert!(tables["largest"][0]["bytes"].as_f64().unwrap() > 0.0);
    assert!(tables["largest"][0]["rowEstimate"].is_number());
    let health = ipc
        .call("database_health", json!({ "connectionId": id }))
        .unwrap();
    assert!(health["sizeBytes"].as_f64().unwrap() > 0.0);
    assert!(health["connections"].as_u64().unwrap() >= 1);
}

#[test]
fn a_connection_being_opened_says_how_far_it_is_and_can_be_stopped() {
    // A server that takes the call and never says a word.
    let silent = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = silent.local_addr().unwrap().port();
    let ipc = setup();
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": config("Silent", "127.0.0.1", port), "password": { "kind": "set", "value": "x" } }),
        )
        .unwrap();
    let id = json!({ "id": saved["id"] });
    assert_eq!(ipc.call("connect_stage", id.clone()).unwrap(), Value::Null);
    assert_eq!(
        ipc.call("cancel_connect", id.clone()).unwrap(),
        json!(false)
    );

    let error = std::thread::scope(|scope| {
        let (window, args) = (ipc.webview.clone(), id.clone());
        let connecting = scope.spawn(move || call(&window, "connect_connection", args));
        let waiting = (0..200).any(|_| {
            std::thread::sleep(Duration::from_millis(10));
            ipc.call("connect_stage", id.clone()).unwrap() == json!("database")
        });
        assert!(waiting, "it never got to the database");
        assert_eq!(ipc.call("cancel_connect", id.clone()).unwrap(), json!(true));
        connecting.join().unwrap().unwrap_err()
    });
    assert_eq!(error["code"], "CANCELLED");
    assert_eq!(ipc.call("connect_stage", id.clone()).unwrap(), Value::Null);
    // It is not open, and it can be tried again.
    let health = ipc.call("connection_health", json!({ "connectionId": saved["id"] }));
    assert_eq!(health.unwrap_err()["code"], "NOT_CONNECTED");
}

#[test]
fn a_changed_safe_mode_reaches_an_open_connection() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut settings = config("Follow", "localhost", 54329);
    settings["user"] = json!("angkor");
    settings["database"] = json!("angkordb_dev");
    let mut saved = ipc
        .call(
            "save_connection",
            json!({ "config": settings, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap().to_owned();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    // The answer of the last statement: how it ended, or the server's error code.
    let run = |tab: &str, sql: &str| -> String {
        let done = ipc
            .call(
                "run_query",
                json!({ "connectionId": id, "tabId": tab, "sql": sql }),
            )
            .unwrap();
        let last = done["statements"].as_array().unwrap().last().unwrap();
        let outcome = &last["outcome"];
        match outcome["kind"].as_str().unwrap() {
            "error" => outcome["error"]["pgCode"]
                .as_str()
                .unwrap_or("refused")
                .to_owned(),
            other => other.to_owned(),
        }
    };
    let mut switch = |mode: &str| {
        saved["safeMode"] = json!(mode);
        saved = ipc
            .call(
                "save_connection",
                json!({ "config": saved, "password": { "kind": "keep" } }),
            )
            .unwrap();
    };
    let write = "INSERT INTO safe_mode_follow.t VALUES (1)";
    run(
        "setup",
        "DROP SCHEMA IF EXISTS safe_mode_follow CASCADE; CREATE SCHEMA safe_mode_follow; \
         CREATE TABLE safe_mode_follow.t (i int)",
    );
    assert_eq!(run("plain", write), "command");
    // One tab is in the middle of a transaction, and in a savepoint of it.
    assert_eq!(
        run("open", &format!("BEGIN; {write}; SAVEPOINT s")),
        "command"
    );

    switch("read-only");
    assert_eq!(run("plain", write), "25006", "a tab that was already open");
    assert_eq!(run("new", write), "25006", "a tab opened afterwards");
    assert_eq!(run("open", write), "25006", "inside the open transaction");
    assert_eq!(
        run("open", &format!("ROLLBACK TO s; {write}")),
        "25006",
        "after going back to the savepoint"
    );
    assert_eq!(
        run("open", &format!("ROLLBACK; {write}")),
        "25006",
        "after the transaction, in one script"
    );
    assert_eq!(run("plain", "SELECT * FROM safe_mode_follow.t"), "rows");
    let refused = ipc
        .call(
            "apply_changes",
            json!({ "connectionId": id, "schema": "safe_mode_follow", "table": "t",
                    "changes": { "label": "main", "updates": [], "inserts": [], "deletes": [] } }),
        )
        .unwrap_err();
    assert_eq!(
        refused["message"],
        "This connection is read-only (safe mode)."
    );

    switch("off");
    assert_eq!(run("plain", write), "command", "writes are allowed again");
    assert_eq!(run("open", write), "command");
    assert_eq!(
        run("setup", "DROP SCHEMA safe_mode_follow CASCADE"),
        "command"
    );
}

#[test]
fn unsaved_changes_are_remembered_and_drive_the_window_hooks() {
    use angkordb_lib::state::WindowHooks;
    use angkordb_lib::windows::Start;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU32, Ordering};

    let ipc = setup();
    let state = ipc._app.state::<AppState>();

    // Without hooks (as in tests) the commands still work and the counts are kept per window.
    assert_eq!(state.unsaved_changes(), 0);
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "main", "count": 3 }),
    )
    .unwrap();
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "window-2", "count": 2 }),
    )
    .unwrap();
    assert_eq!(state.unsaved_changes(), 5);
    let elsewhere = |label: &str| {
        ipc.call("unsaved_elsewhere", json!({ "label": label }))
            .unwrap()
    };
    assert_eq!(elsewhere("main"), json!(true));
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "window-2", "count": 0 }),
    )
    .unwrap();
    assert_eq!(elsewhere("main"), json!(false));
    assert_eq!(elsewhere("window-2"), json!(true));
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "window-2", "count": 2 }),
    )
    .unwrap();
    ipc.call("quit_app", json!({ "label": "main" })).unwrap();
    ipc.call("close_window", json!({ "label": "window-2" }))
        .unwrap();
    assert_eq!(state.unsaved_changes(), 0);

    // With hooks: each window's edited dot follows "is there anything unsaved in it".
    let dots = Arc::new(Mutex::new(Vec::new()));
    let quits = Arc::new(AtomicU32::new(0));
    let asked = Arc::new(Mutex::new(Vec::new()));
    let closed = Arc::new(Mutex::new(Vec::new()));
    let opened = Arc::new(Mutex::new(Vec::new()));
    let focused = Arc::new(Mutex::new(Vec::new()));
    let opens = Arc::new(AtomicU32::new(0));
    let menus = Arc::new(Mutex::new(Vec::new()));
    state.set_window_hooks(WindowHooks {
        set_edited: {
            let dots = dots.clone();
            Box::new(move |label, edited| dots.lock().unwrap().push((label.to_owned(), edited)))
        },
        quit: {
            let quits = quits.clone();
            Box::new(move || {
                quits.fetch_add(1, Ordering::SeqCst);
            })
        },
        ask_quit: {
            let asked = asked.clone();
            Box::new(move |label| asked.lock().unwrap().push(label.to_owned()))
        },
        close_window: {
            let closed = closed.clone();
            Box::new(move |label| closed.lock().unwrap().push(label.to_owned()))
        },
        open_window: {
            let opened = opened.clone();
            Box::new(move |start| opened.lock().unwrap().push(start))
        },
        focus_window: {
            let focused = focused.clone();
            Box::new(move |label| focused.lock().unwrap().push(label.to_owned()))
        },
        open_settings: {
            let opens = opens.clone();
            Box::new(move || {
                opens.fetch_add(1, Ordering::SeqCst);
            })
        },
        update_menu: {
            let menus = menus.clone();
            Box::new(move |updates| menus.lock().unwrap().push(updates.len()))
        },
    });
    for count in [1, 4, 0] {
        ipc.call(
            "set_unsaved_changes",
            json!({ "label": "main", "count": count }),
        )
        .unwrap();
    }
    assert_eq!(
        *dots.lock().unwrap(),
        [
            ("main".to_owned(), true),
            ("main".to_owned(), true),
            ("main".to_owned(), false)
        ]
    );
    assert_eq!(state.unsaved_changes(), 0);

    // Quitting: the window that answers is done; the next one with edits is asked; with none
    // left the app exits.
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "window-2", "count": 1 }),
    )
    .unwrap();
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "main", "count": 1 }),
    )
    .unwrap();
    ipc.call("quit_app", json!({ "label": "main" })).unwrap();
    assert_eq!(*asked.lock().unwrap(), ["window-2"]);
    assert_eq!(quits.load(Ordering::SeqCst), 0);
    ipc.call("quit_app", json!({ "label": "window-2" }))
        .unwrap();
    assert_eq!(quits.load(Ordering::SeqCst), 1);
    assert_eq!(asked.lock().unwrap().len(), 1);

    // A job in the background holds back quitting like edits do, without the dot.
    dots.lock().unwrap().clear();
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "main", "count": 0, "running": 1 }),
    )
    .unwrap();
    assert_eq!(*dots.lock().unwrap(), [("main".to_owned(), false)]);
    assert_eq!(state.unsaved_changes(), 1);
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "main", "count": 0, "running": 0 }),
    )
    .unwrap();
    assert_eq!(state.unsaved_changes(), 0);

    // Closing a window is its own hook, and its edits stop counting.
    ipc.call(
        "set_unsaved_changes",
        json!({ "label": "window-2", "count": 2 }),
    )
    .unwrap();
    ipc.call("close_window", json!({ "label": "window-2" }))
        .unwrap();
    assert_eq!(*closed.lock().unwrap(), ["window-2"]);
    assert_eq!(state.unsaved_changes(), 0);

    // A connection is open in one window at a time: the second window is told no, and the
    // first is brought forward. It is free again once its window lets go.
    let claim = |label: &str, id: &str| {
        ipc.call(
            "claim_connection",
            json!({ "label": label, "connectionId": id }),
        )
        .unwrap()
    };
    assert_eq!(claim("main", "c1"), json!(true));
    assert_eq!(claim("window-3", "c1"), json!(false));
    assert_eq!(*focused.lock().unwrap(), ["main"]);
    assert_eq!(claim("window-3", "c2"), json!(true));
    // A window can have several; letting one go frees only that one.
    assert_eq!(claim("main", "c3"), json!(true));
    ipc.call(
        "release_connection",
        json!({ "label": "main", "connectionId": "c1" }),
    )
    .unwrap();
    assert_eq!(claim("window-3", "c1"), json!(true));
    assert_eq!(claim("window-3", "c3"), json!(false));

    // New windows: blank, on the connection form, or on a connection.
    for args in [
        json!({ "connectionId": null, "newConnection": false }),
        json!({ "connectionId": null, "newConnection": true }),
        json!({ "connectionId": "c9", "newConnection": false }),
    ] {
        ipc.call("open_window", args).unwrap();
    }
    assert_eq!(
        *opened.lock().unwrap(),
        [
            Start::Welcome,
            Start::NewConnection,
            Start::Connection("c9".into())
        ]
    );

    // The settings window is asked for through the hook, once per call.
    assert_eq!(opens.load(Ordering::SeqCst), 0);
    ipc.call("open_settings", json!({})).unwrap();
    ipc.call("open_settings", json!({})).unwrap();
    assert_eq!(opens.load(Ordering::SeqCst), 2);

    // The page's word on the menu items reaches the hook as it was sent.
    ipc.call(
        "update_menu",
        json!({ "label": "main", "updates": [
            { "id": "tabs.new", "accelerator": "Cmd+T", "enabled": true },
            { "id": "query.stop", "accelerator": null, "enabled": false } ] }),
    )
    .unwrap();
    assert_eq!(*menus.lock().unwrap(), [2]);
}

#[test]
fn history_and_saved_queries_through_ipc() {
    let ipc = setup();

    // Nothing yet; the arguments are the ones the UI sends.
    let none = ipc
        .call(
            "list_history",
            json!({ "query": "", "connectionId": null, "filter": "everything",
                    "limit": 50, "offset": 0 }),
        )
        .unwrap();
    assert_eq!(none, json!([]));

    let saved = ipc
        .call(
            "save_query",
            json!({ "input": { "id": null, "connectionId": "c1", "name": "Orders",
                               "folder": "Reports", "description": "All of them",
                               "sql": "SELECT * FROM orders" } }),
        )
        .unwrap();
    assert!(saved["id"].is_u64());
    assert_eq!(saved["connectionId"], "c1");
    assert_eq!(saved["folder"], "Reports");
    assert_eq!(saved["description"], "All of them");
    assert!(saved["createdAt"].is_number());

    let renamed = ipc
        .call(
            "save_query",
            json!({ "input": { "id": saved["id"], "connectionId": null, "name": "Orders 2",
                               "folder": "", "description": "", "sql": "SELECT 2" } }),
        )
        .unwrap();
    assert_eq!(renamed["connectionId"], Value::Null);

    let listed = ipc
        .call("list_saved_queries", json!({ "connectionId": "other" }))
        .unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["name"], "Orders 2");

    let invalid = ipc
        .call(
            "save_query",
            json!({ "input": { "id": null, "connectionId": null, "name": " ",
                               "folder": "", "description": "", "sql": "SELECT 1" } }),
        )
        .unwrap_err();
    assert_eq!(invalid["code"], "VALIDATION");

    ipc.call(
        "move_saved_query",
        json!({ "id": saved["id"], "folder": "Reports", "before": null }),
    )
    .unwrap();
    let gone = ipc
        .call(
            "move_saved_query",
            json!({ "id": 999, "folder": "", "before": null }),
        )
        .unwrap_err();
    assert_eq!(gone["code"], "NOT_FOUND");

    ipc.call("delete_saved_query", json!({ "id": saved["id"] }))
        .unwrap();
    let after = ipc
        .call("list_saved_queries", json!({ "connectionId": null }))
        .unwrap();
    assert_eq!(after, json!([]));

    ipc.call("clear_history", json!({ "connectionId": null }))
        .unwrap();
    ipc.call("delete_history_entry", json!({ "id": 1 }))
        .unwrap();
}

#[test]
fn running_queries_is_recorded_in_the_history_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    ipc.call(
        "run_query",
        json!({ "connectionId": id, "tabId": "query:1",
                "sql": "SELECT 'é' AS first;\n  SELECT 2 AS second; SELEC 3" }),
    )
    .unwrap();

    let history = ipc
        .call(
            "list_history",
            json!({ "query": "", "connectionId": id, "filter": "everything",
                    "limit": 50, "offset": 0 }),
        )
        .unwrap();
    let entries = history.as_array().unwrap();
    assert_eq!(entries.len(), 3);
    // Newest first, each statement on its own (not the whole script), with how it went.
    assert_eq!(entries[0]["sql"], "SELEC 3");
    assert_eq!(entries[0]["ok"], false);
    assert_eq!(entries[1]["sql"], "SELECT 2 AS second");
    assert_eq!(entries[1]["ok"], true);
    assert_eq!(entries[1]["rows"], 1);
    assert_eq!(entries[1]["times"], 1);
    assert_eq!(entries[1]["changes"], false);
    assert_eq!(entries[0]["rows"], Value::Null);
    assert_eq!(entries[2]["sql"], "SELECT 'é' AS first");
    assert_eq!(entries[2]["connectionId"], id);
    assert!(entries[2]["durationMs"].is_u64());
    assert!(entries[2]["ranAt"].as_f64().unwrap() > 1.0e12);
}

#[test]
fn explain_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    // The shape the plan view reads.
    let plain = ipc
        .call(
            "explain_query",
            json!({ "connectionId": id, "tabId": "query:1",
                    "sql": "SELECT * FROM public.users WHERE id = 1", "analyze": false }),
        )
        .unwrap();
    assert_eq!(plain["outcome"]["kind"], "plan");
    let plan: Value = serde_json::from_str(plain["outcome"]["json"].as_str().unwrap()).unwrap();
    assert!(plan[0]["Plan"]["Node Type"].is_string());
    assert_eq!(plain["analyzed"], false);
    assert_eq!(plain["rolledBack"], false);
    assert_eq!(plain["statementKind"], "read");
    assert_eq!(plain["command"], "SELECT");
    assert!(plain["durationMs"].is_u64());

    let analyzed = ipc
        .call(
            "explain_query",
            json!({ "connectionId": id, "tabId": "query:1",
                    "sql": "UPDATE public.short_codes SET label = label", "analyze": true }),
        )
        .unwrap();
    assert_eq!(analyzed["analyzed"], true);
    assert_eq!(analyzed["rolledBack"], true);
    assert_eq!(analyzed["statementKind"], "write");
    assert_eq!(analyzed["command"], "UPDATE");

    // A server error stays in the result, with where it is in the text.
    let failed = ipc
        .call(
            "explain_query",
            json!({ "connectionId": id, "tabId": "query:1",
                    "sql": "SELECT * FROM no_such_table", "analyze": false }),
        )
        .unwrap();
    assert_eq!(failed["outcome"]["kind"], "error");
    assert_eq!(failed["outcome"]["error"]["pgCode"], "42P01");
    assert_eq!(failed["outcome"]["offset"], 14);

    // Not exactly one statement: the command itself fails, with a message to show.
    let two = ipc
        .call(
            "explain_query",
            json!({ "connectionId": id, "tabId": "query:1", "sql": "SELECT 1; SELECT 2", "analyze": false }),
        )
        .unwrap_err();
    assert_eq!(two["code"], "VALIDATION");
}

#[test]
fn table_structure_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    // The shape the Structure view reads.
    let s = ipc
        .call(
            "table_structure",
            json!({ "connectionId": id, "schema": "public", "table": "orders" }),
        )
        .unwrap();
    let health = ipc
        .call(
            "table_health",
            json!({ "connectionId": id, "schema": "public", "table": "orders" }),
        )
        .unwrap();
    assert!(health["deadRows"].is_number());
    assert_eq!(health["canAnalyze"], true);
    let needed = |name: &str| {
        let indexes = health["indexes"].as_array().unwrap();
        indexes.iter().find(|i| i["name"] == name).unwrap()["needed"].clone()
    };
    assert_eq!(needed("orders_pkey"), true);
    assert_eq!(needed("orders_open_idx"), false);
    let column =
        json!({ "connectionId": id, "schema": "public", "table": "orders", "column": "status" });
    let known = ipc.call("column_statistics", column).unwrap();
    assert!(known["missing"].is_string() || known["summary"]["common"][0]["share"].is_number());
    let exact = ipc
        .call(
            "summarize_column",
            json!({ "connectionId": id, "tabId": "summary:1", "schema": "public",
                    "table": "orders", "column": "status", "rawWhere": null,
                    "filters": [{ "column": "status", "op": "eq", "values": ["paid"] }] }),
        )
        .unwrap();
    assert_eq!(exact["kind"], "done");
    assert_eq!(exact["summary"]["distinct"], 1.0);
    assert_eq!(exact["summary"]["common"][0]["text"], "paid");
    assert_eq!(s["schema"], "public");
    assert_eq!(s["kind"], "table");
    assert_eq!(s["info"]["owner"], "angkor");
    assert!(s["info"]["totalBytes"].is_number());
    assert!(s["info"]["rowEstimate"].is_number());
    assert_eq!(s["info"]["persistence"], "permanent");
    assert_eq!(s["columns"][0]["name"], "id");
    assert_eq!(s["columns"][0]["typeName"], "bigint");
    assert_eq!(s["columns"][0]["isPrimaryKey"], true);
    assert_eq!(s["columns"][0]["nullable"], false);
    assert_eq!(s["columns"][1]["foreignKeys"][0]["table"], "users");
    assert_eq!(s["indexes"][0]["name"], "orders_pkey");
    assert_eq!(s["indexes"][0]["constraint"], "orders_pkey");
    assert!(s["indexes"][0]["sizeBytes"].is_number());
    let kinds: Vec<&str> = s["constraints"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["kind"].as_str().unwrap())
        .collect();
    assert_eq!(kinds, ["primaryKey", "check", "foreignKey"]);
    assert_eq!(s["constraints"][2]["references"], "public.users");
    assert!(
        s["ddl"]
            .as_str()
            .unwrap()
            .starts_with("CREATE TABLE public.orders (")
    );
    assert!(
        s["prerequisites"]
            .as_str()
            .unwrap()
            .contains("CREATE SEQUENCE public.orders_id_seq")
    );

    let users = ipc
        .call(
            "table_structure",
            json!({ "connectionId": id, "schema": "public", "table": "users" }),
        )
        .unwrap();
    assert_eq!(users["triggers"][0]["name"], "users_touch_updated_at");
    assert_eq!(users["triggers"][0]["timing"], "BEFORE");
    assert_eq!(users["triggers"][0]["state"], "enabled");
    assert_eq!(users["columns"][0]["identity"], "always");

    let err = ipc
        .call(
            "table_structure",
            json!({ "connectionId": id, "schema": "public", "table": "nope" }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "NOT_FOUND");
}

#[test]
fn structure_changes_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    // A throwaway table in the dev database, removed at the end.
    let table = "ang37_ipc_scratch";
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:1", "sql": sql }),
        )
        .unwrap()
    };
    run(&format!(
        "DROP TABLE IF EXISTS public.{table}; CREATE TABLE public.{table} (id integer PRIMARY KEY, label text)"
    ));

    // The JSON the editor sends: a tagged change with camelCase fields.
    let changes = json!([
        { "kind": "addColumn", "name": "added", "typeName": "integer", "nullable": false,
          "defaultValue": "0", "comment": null },
        { "kind": "alterColumn", "column": "label", "newName": "title", "typeName": null,
          "using": null, "nullable": null,
          "defaultValue": { "kind": "set", "expression": "'x'" },
          "comment": { "kind": "set", "text": "A title" } },
        { "kind": "createIndex", "name": "ang37_idx", "method": "btree",
          "columns": [{ "text": "added", "isExpression": false, "descending": true }],
          "unique": false, "whereClause": null, "concurrently": true },
        { "kind": "addForeignKey", "name": null, "columns": ["id"], "refSchema": "public",
          "refTable": table, "refColumns": ["id"], "onDelete": "cascade", "onUpdate": "noAction",
          "notValid": true },
    ]);
    let args =
        json!({ "connectionId": id, "schema": "public", "table": table, "changes": changes });

    let preview = ipc.call("preview_structure_changes", args.clone()).unwrap();
    let statements = preview["statements"].as_array().unwrap();
    assert_eq!(statements.len(), 6);
    assert_eq!(
        statements[0]["sql"],
        format!(
            "ALTER TABLE \"public\".\"{table}\" ADD COLUMN \"added\" integer DEFAULT 0 NOT NULL;"
        )
    );
    assert_eq!(statements[0]["change"], 1);
    assert_eq!(statements[0]["concurrent"], false);
    assert_eq!(statements[0]["destructive"], false);
    assert!(
        statements[3]["sql"]
            .as_str()
            .unwrap()
            .starts_with("COMMENT ON COLUMN")
    );
    assert!(
        statements[5]["sql"]
            .as_str()
            .unwrap()
            .ends_with("NOT VALID;")
    );
    let index = statements.iter().find(|s| s["concurrent"] == true).unwrap();
    assert!(
        index["sql"]
            .as_str()
            .unwrap()
            .starts_with("CREATE INDEX CONCURRENTLY \"ang37_idx\"")
    );
    let text = preview["sql"].as_str().unwrap();
    assert!(
        text.contains("In one transaction") && text.contains("CONCURRENTLY can't run"),
        "{text}"
    );

    let applied = ipc.call("apply_structure_changes", args).unwrap();
    assert_eq!(applied["statements"], 6);
    assert_eq!(applied["failedConcurrent"], Value::Null);

    let structure = ipc
        .call(
            "table_structure",
            json!({ "connectionId": id, "schema": "public", "table": table }),
        )
        .unwrap();
    let names: Vec<&str> = structure["columns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["id", "title", "added"]);
    assert!(
        structure["indexes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|i| i["name"] == "ang37_idx")
    );
    let fk = structure["constraints"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["kind"] == "foreignKey")
        .unwrap();
    assert_eq!(fk["validated"], false);

    // A mistake in a change is a validation error that names the change.
    let bad = ipc
        .call(
            "preview_structure_changes",
            json!({ "connectionId": id, "schema": "public", "table": table, "changes": [
                { "kind": "addColumn", "name": "ok", "typeName": "text", "nullable": true,
                  "defaultValue": null, "comment": null },
                { "kind": "addColumn", "name": "x", "typeName": "text; DROP TABLE users",
                  "nullable": true, "defaultValue": null, "comment": null },
            ]}),
        )
        .unwrap_err();
    assert_eq!(bad["code"], "VALIDATION");
    assert!(
        bad["message"]
            .as_str()
            .unwrap()
            .starts_with("Change 2 of 2:"),
        "{bad}"
    );

    run(&format!("DROP TABLE public.{table}"));
}

#[test]
fn a_read_only_connection_refuses_structure_changes() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let err = ipc
        .call(
            "apply_structure_changes",
            json!({ "connectionId": id, "schema": "public", "table": "users", "changes": [
                { "kind": "dropColumn", "column": "bio", "cascade": false }
            ]}),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert!(
        err["message"].as_str().unwrap().contains("read-only"),
        "{err}"
    );
    // The same goes for the diagram's pending changes.
    let err = ipc
        .call(
            "apply_diagram_changes",
            json!({ "connectionId": id, "statements": ["CREATE TABLE \"public\".\"nope\" (\"id\" int)"] }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert!(
        err["message"].as_str().unwrap().contains("read-only"),
        "{err}"
    );
    // And for a data sync.
    let err = ipc
        .call(
            "apply_data_sync",
            json!({ "connectionId": id, "statements": ["DELETE FROM \"public\".\"users\" WHERE false"] }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert!(
        err["message"].as_str().unwrap().contains("read-only"),
        "{err}"
    );
    // The preview is only text: it still works.
    let preview = ipc
        .call(
            "preview_structure_changes",
            json!({ "connectionId": id, "schema": "public", "table": "users", "changes": [
                { "kind": "dropColumn", "column": "bio", "cascade": false }
            ]}),
        )
        .unwrap();
    assert_eq!(preview["statements"][0]["destructive"], true);
}

#[test]
fn object_operations_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:1", "sql": sql }),
        )
        .unwrap()
    };
    run("DROP TABLE IF EXISTS public.ang38_a, public.ang38_b");

    let create = json!({ "kind": "createTable", "schema": "public", "name": "ang38_a", "comment": null,
        "columns": [
            { "name": "id", "typeName": "bigint", "nullable": false, "defaultValue": null,
              "identity": "always", "primaryKey": true, "comment": null },
            { "name": "at", "typeName": "timestamp with time zone", "nullable": false,
              "defaultValue": "now()", "identity": null, "primaryKey": false, "comment": "When" }
        ] });
    let preview = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": create }),
        )
        .unwrap();
    assert_eq!(preview["statements"].as_array().unwrap().len(), 2);
    assert_eq!(preview["statements"][0]["destructive"], false);
    assert!(
        preview["sql"]
            .as_str()
            .unwrap()
            .contains("GENERATED ALWAYS AS IDENTITY")
    );
    assert_eq!(
        ipc.call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": create })
        )
        .unwrap(),
        2
    );

    let rename = json!({ "kind": "rename", "objectKind": "table", "schema": "public",
        "name": "ang38_a", "newName": "ang38_b" });
    ipc.call(
        "apply_object_operation",
        json!({ "connectionId": id, "operation": rename }),
    )
    .unwrap();
    let truncate = json!({ "kind": "truncate", "schema": "public", "name": "ang38_b",
        "restartIdentity": true, "cascade": false });
    let preview = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": truncate }),
        )
        .unwrap();
    assert_eq!(preview["statements"][0]["destructive"], true);
    assert!(
        preview["sql"]
            .as_str()
            .unwrap()
            .contains("RESTART IDENTITY")
    );
    ipc.call(
        "apply_object_operation",
        json!({ "connectionId": id, "operation": truncate }),
    )
    .unwrap();

    // A mistake is a validation error.
    let bad = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": { "kind": "createTable", "schema": "public",
                "name": "x", "comment": null, "columns": [] } }),
        )
        .unwrap_err();
    assert_eq!(bad["code"], "VALIDATION");

    let drop = json!({ "kind": "drop", "objectKind": "table", "schema": "public",
        "name": "ang38_b", "cascade": false });
    ipc.call(
        "apply_object_operation",
        json!({ "connectionId": id, "operation": drop }),
    )
    .unwrap();
    // Gone: a second drop fails with the server's message.
    let gone = ipc
        .call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": drop }),
        )
        .unwrap_err();
    assert_eq!(gone["code"], "POSTGRES");
}

#[test]
fn a_read_only_connection_refuses_object_operations() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let err = ipc
        .call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": { "kind": "drop", "objectKind": "table",
                "schema": "public", "name": "users", "cascade": true } }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert!(err["message"].as_str().unwrap().contains("read-only"));
}

#[test]
fn definitions_and_sequences_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    // The oid comes from the sidebar's own listing.
    let objects = ipc
        .call(
            "list_objects",
            json!({ "connectionId": id, "schema": "public" }),
        )
        .unwrap();
    let find = |name: &str, kind: &str| {
        objects
            .as_array()
            .unwrap()
            .iter()
            .find(|o| o["name"] == name && o["kind"] == kind)
            .unwrap_or_else(|| panic!("{name} is not listed"))
            .clone()
    };
    let greet = find("greet", "function");
    let def = ipc
        .call(
            "object_definition",
            json!({ "connectionId": id, "kind": "function", "schema": "public",
                    "name": "greet", "oid": greet["oid"] }),
        )
        .unwrap();
    assert_eq!(def["title"], "greet()");
    let sql = def["sql"].as_str().unwrap();
    assert!(
        sql.starts_with("CREATE OR REPLACE FUNCTION public.greet"),
        "{sql}"
    );
    // PostgreSQL writes its own dollar-quote tag.
    assert!(
        sql.contains("$function$") && sql.contains("Hello; "),
        "{sql}"
    );

    let view = ipc
        .call(
            "object_definition",
            json!({ "connectionId": id, "kind": "view", "schema": "public",
                    "name": "user_order_totals", "oid": 0 }),
        )
        .unwrap();
    assert!(
        view["sql"]
            .as_str()
            .unwrap()
            .starts_with("CREATE OR REPLACE VIEW public.user_order_totals AS")
    );

    let seq = ipc
        .call(
            "sequence_info",
            json!({ "connectionId": id, "schema": "public", "name": "orders_id_seq" }),
        )
        .unwrap();
    assert_eq!(seq["dataType"], "bigint");
    assert_eq!(seq["increment"], "1");
    assert_eq!(seq["ownedBy"], "public.orders.id");
    assert!(seq["lastValue"].is_string());

    // Operations: the JSON the dialogs send.
    let set = json!({ "kind": "setSequence", "schema": "public", "name": "orders_id_seq",
        "value": "1000", "isCalled": true });
    let preview = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": set }),
        )
        .unwrap();
    assert!(
        preview["sql"]
            .as_str()
            .unwrap()
            .contains("setval('\"public\".\"orders_id_seq\"'::regclass, 1000, true)")
    );
    let add = json!({ "kind": "addEnumValue", "schema": "public", "name": "user_status",
        "value": "retired", "position": { "before": false, "existing": "suspended" },
        "ifNotExists": true });
    let preview = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": add }),
        )
        .unwrap();
    assert!(
        preview["sql"]
            .as_str()
            .unwrap()
            .contains("ADD VALUE IF NOT EXISTS 'retired' AFTER 'suspended'")
    );
    let refresh = json!({ "kind": "refreshMaterializedView", "schema": "billing",
        "name": "monthly_revenue", "concurrently": true, "withNoData": true });
    let bad = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": refresh }),
        )
        .unwrap_err();
    assert_eq!(bad["code"], "VALIDATION");
}

#[test]
fn databases_and_schemas_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let options = ipc
        .call("database_options", json!({ "connectionId": id }))
        .unwrap();
    assert_eq!(options["currentRole"], "angkor");
    assert!(
        options["templates"]
            .as_array()
            .unwrap()
            .contains(&json!("template0"))
    );
    assert!(
        options["encodings"]
            .as_array()
            .unwrap()
            .contains(&json!("UTF8"))
    );
    assert!(
        options["roles"]
            .as_array()
            .unwrap()
            .contains(&json!("angkor"))
    );

    let name = format!("angkordb_ddl_{}_ipc", std::process::id());
    let create = json!({ "kind": "createDatabase", "name": name, "owner": "angkor",
        "template": "template0", "encoding": "UTF8" });
    let preview = ipc
        .call(
            "preview_object_operation",
            json!({ "connectionId": id, "operation": create }),
        )
        .unwrap();
    assert_eq!(preview["statements"][0]["concurrent"], true);
    assert_eq!(preview["statements"][0]["destructive"], false);
    assert!(preview["sql"].as_str().unwrap().contains("ENCODING 'UTF8'"));
    assert_eq!(
        ipc.call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": create })
        )
        .unwrap(),
        1
    );
    assert_eq!(
        ipc.call(
            "database_connections",
            json!({ "connectionId": id, "name": name })
        )
        .unwrap(),
        0
    );
    let schema = json!({ "kind": "createSchema", "name": "ipc_s", "owner": null });
    let _ = schema;
    let drop = json!({ "kind": "dropDatabase", "name": name, "force": false });
    assert_eq!(
        ipc.call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": drop })
        )
        .unwrap(),
        1
    );
    // The one you are in is refused with a message.
    let current = json!({ "kind": "dropDatabase", "name": "angkordb_dev", "force": true });
    let err = ipc
        .call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": current }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
}

#[test]
fn the_process_list_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let list = ipc
        .call("list_activity", json!({ "connectionId": id }))
        .unwrap();
    // The numbers of the server come with it.
    let connections = list["backends"].as_array().unwrap().len() as u64;
    assert!(list["maxConnections"].as_u64().unwrap() >= connections);
    assert!(list["blocksHit"].as_f64().unwrap() > 0.0, "{list}");
    assert!(list["blocksRead"].as_f64().unwrap() >= 0.0);
    let rows = list["backends"].as_array().unwrap();
    let me = rows
        .iter()
        .find(|r| r["isSelf"] == json!(true))
        .expect("this connection is in the list");
    assert_eq!(me["application"], "AngkorDB");
    assert!(me["pid"].is_u64());
    assert!(me["blockedBy"].is_array());

    // Stopping the connection the list is read with is refused; a pid nobody has is "not found".
    let own = me["pid"].as_u64().unwrap();
    let err = ipc
        .call(
            "terminate_backend",
            json!({ "connectionId": id, "pid": own }),
        )
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    let gone = ipc
        .call(
            "cancel_backend",
            json!({ "connectionId": id, "pid": 2_000_000_000u64 }),
        )
        .unwrap();
    assert_eq!(gone, json!(false));
}

#[test]
fn an_export_goes_on_when_the_connection_switches_database() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let folder = tempfile::tempdir().unwrap();
    let path = folder.path().join("slow.ndjson");
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let job = ipc
        .call(
            "start_export",
            json!({ "connectionId": id, "request": {
                "source": { "kind": "query", "name": null,
                    "sql": "SELECT n, pg_sleep(0.2) IS NULL AS late FROM generate_series(1, 5) n" },
                "format": { "kind": "json", "ndjson": true },
                "path": path } }),
        )
        .unwrap();
    let status = || ipc.call("export_status", json!({ "id": job })).unwrap();
    let state = || status()["state"].as_str().unwrap().to_owned();
    // It is under way: it has a connection of its own.
    for _ in 0..100 {
        if status()["current"].is_string() {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(state(), "running", "{}", status());
    ipc.call(
        "switch_database",
        json!({ "connectionId": id, "database": "postgres" }),
    )
    .unwrap();
    assert_eq!(state(), "running", "{}", status());
    for _ in 0..100 {
        if state() != "running" {
            break;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(state(), "done", "{}", status());
    assert_eq!(std::fs::read_to_string(&path).unwrap().lines().count(), 5);
}

#[test]
fn a_read_only_connection_refuses_to_stop_a_backend() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    // Looking is fine; changing what others run is not.
    ipc.call("list_activity", json!({ "connectionId": id }))
        .unwrap();
    let err = ipc
        .call("cancel_backend", json!({ "connectionId": id, "pid": 1 }))
        .unwrap_err();
    assert_eq!(err["code"], "VALIDATION");
    assert!(err["message"].as_str().unwrap().contains("read-only"));
}

const ROLE_ATTRIBUTES: &str = r#"{ "canLogin": true, "superuser": false, "createDb": false,
    "createRole": false, "inherit": true, "replication": false, "bypassRls": false,
    "connectionLimit": null, "validUntil": null }"#;

fn dev_connection(ipc: &Ipc, safe_mode: &str) -> String {
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["safeMode"] = json!(safe_mode);
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap().to_owned();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    id
}

#[test]
fn roles_and_privileges_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let name = format!("angkordb_role_ipc_{}", std::process::id());
    let attributes: Value = serde_json::from_str(ROLE_ATTRIBUTES).unwrap();
    let _ = ipc.call(
        "apply_role_operation",
        json!({ "connectionId": id, "operation": { "kind": "drop", "name": name,
                "reassignTo": null } }),
    );

    let create = json!({ "kind": "create", "name": name, "attributes": attributes,
                         "password": "pa'ss\\word", "memberOf": [] });
    let preview = ipc
        .call(
            "preview_role_operation",
            json!({ "connectionId": id, "operation": create }),
        )
        .unwrap();
    let text = preview["sql"].as_str().unwrap();
    assert!(
        text.contains("CREATE ROLE") && text.contains("••••••••"),
        "{text}"
    );
    assert!(!text.contains("SCRAM") && !text.contains("pa'ss"), "{text}");
    assert_eq!(preview["statements"].as_array().unwrap().len(), 1);

    let ran = ipc
        .call(
            "apply_role_operation",
            json!({ "connectionId": id, "operation": create }),
        )
        .unwrap();
    assert_eq!(ran, json!(1));
    let roles = ipc
        .call("list_roles", json!({ "connectionId": id }))
        .unwrap();
    let mine = roles
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == json!(name))
        .expect("the new role is listed");
    assert_eq!(mine["canLogin"], json!(true));
    assert_eq!(mine["connectionLimit"], json!(null));
    assert_eq!(mine["memberOf"], json!([]));
    assert_eq!(mine["predefined"], json!(false));

    let alter = json!({ "kind": "alter", "name": name, "newName": null, "attributes": attributes,
                        "password": { "kind": "keep" }, "memberOf": ["pg_read_all_data"],
                        "previousMemberOf": [] });
    ipc.call(
        "apply_role_operation",
        json!({ "connectionId": id, "operation": alter }),
    )
    .unwrap();

    // The matrix of a table, a change through it, and the defaults.
    let target = json!({ "kind": "relation", "schema": "public", "name": "users" });
    let matrix = ipc
        .call(
            "object_privileges",
            json!({ "connectionId": id, "target": target }),
        )
        .unwrap();
    assert_eq!(matrix["privileges"][0], json!("SELECT"));
    assert_eq!(matrix["rows"][0]["grantee"], json!(null));
    let grant =
        json!([{ "target": target, "grantee": name, "privilege": "SELECT", "grant": true }]);
    let shown = ipc
        .call(
            "preview_privilege_changes",
            json!({ "connectionId": id, "changes": grant }),
        )
        .unwrap();
    assert!(shown["sql"].as_str().unwrap().contains(&format!(
        "GRANT SELECT ON TABLE \"public\".\"users\" TO \"{name}\";"
    )));
    ipc.call(
        "apply_privilege_changes",
        json!({ "connectionId": id, "changes": grant }),
    )
    .unwrap();
    let after = ipc
        .call(
            "object_privileges",
            json!({ "connectionId": id, "target": target }),
        )
        .unwrap();
    let row = after["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["grantee"] == json!(name))
        .unwrap();
    assert_eq!(row["granted"], json!(["SELECT"]));
    assert!(
        ipc.call("default_privileges", json!({ "connectionId": id }))
            .unwrap()
            .is_array()
    );

    // A bad privilege is a validation error before anything runs.
    let bad = ipc
        .call(
            "preview_privilege_changes",
            json!({ "connectionId": id, "changes": [{ "target": target, "grantee": name,
                    "privilege": "USAGE", "grant": true }] }),
        )
        .unwrap_err();
    assert_eq!(bad["code"], "VALIDATION");

    ipc.call(
        "apply_privilege_changes",
        json!({ "connectionId": id, "changes": [{ "target": target, "grantee": name,
                "privilege": "SELECT", "grant": false }] }),
    )
    .unwrap();
    ipc.call(
        "apply_role_operation",
        json!({ "connectionId": id, "operation": { "kind": "drop", "name": name,
                "reassignTo": null } }),
    )
    .unwrap();
}

#[test]
fn a_read_only_connection_refuses_role_and_privilege_changes() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "read-only");
    // Looking is fine.
    ipc.call("list_roles", json!({ "connectionId": id }))
        .unwrap();
    for (cmd, args) in [
        (
            "apply_role_operation",
            json!({ "connectionId": id, "operation": { "kind": "drop", "name": "x",
                    "reassignTo": null } }),
        ),
        (
            "apply_privilege_changes",
            json!({ "connectionId": id, "changes": [] }),
        ),
    ] {
        let err = ipc.call(cmd, args).unwrap_err();
        assert_eq!(err["code"], "VALIDATION", "{cmd}");
        assert!(err["message"].as_str().unwrap().contains("read-only"));
    }
}

fn ssh_env(name: &str, default: &str) -> String {
    std::env::var(name).unwrap_or_else(|_| default.into())
}

/// The test SSH server (`npm run db:up`), or `false` to skip.
fn ssh_available() -> bool {
    let port: u16 = ssh_env("ANGKORDB_TEST_SSH_PORT", "2222").parse().unwrap();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    if TcpStream::connect_timeout(&addr, Duration::from_secs(1)).is_ok() {
        return true;
    }
    assert!(
        std::env::var("ANGKORDB_REQUIRE_DB").as_deref() != Ok("1"),
        "the test SSH server is not reachable: run `npm run db:up`"
    );
    eprintln!("SKIPPED: test SSH server not reachable. Run `npm run db:up`.");
    false
}

#[test]
fn trusting_and_testing_ssh_need_nothing_open() {
    let ipc = setup();
    let unknown = ipc
        .call("trust_ssh_host", json!({ "fingerprint": "SHA256:nothing" }))
        .unwrap_err();
    assert_eq!(unknown["code"], "VALIDATION");
    // A form without a tunnel has nothing to test.
    let direct = ipc
        .call(
            "test_ssh",
            json!({ "config": config("Plain", "localhost", 5432), "sshSecret": null }),
        )
        .unwrap_err();
    assert_eq!(direct["code"], "VALIDATION");
}

#[test]
fn an_ssh_tunnel_through_ipc_asks_about_the_host_key_then_connects() {
    if !dev_db_available() || !ssh_available() {
        return;
    }
    let ipc = setup();
    let ssh_host = ssh_env("ANGKORDB_TEST_SSH_HOST", "localhost");
    let mut form = config(
        "Over SSH",
        &ssh_env("ANGKORDB_TEST_SSH_DB_HOST", "postgres"),
        5432,
    );
    form["port"] = json!(
        ssh_env("ANGKORDB_TEST_SSH_DB_PORT", "5432")
            .parse::<u16>()
            .unwrap()
    );
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    form["ssh"] = json!({
        "host": ssh_host,
        "port": ssh_env("ANGKORDB_TEST_SSH_PORT", "2222").parse::<u16>().unwrap(),
        "user": "tunnel", "auth": { "kind": "password" }, "hasSecret": false
    });
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" },
                    "sshSecret": { "kind": "set", "value": "tunnel" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    assert_eq!(saved["ssh"]["hasSecret"], json!(true));
    // The secret is in the Keychain stand-in under its own account; the file has none of it.
    assert_eq!(
        ipc.secrets.get(&format!("{id}:ssh")).unwrap().as_deref(),
        Some("tunnel")
    );
    let listed = ipc.call("list_connections", json!({})).unwrap();
    assert!(!listed.to_string().contains("sshSecret"));

    // First time: the host key is not trusted. The error carries what the dialog shows.
    let stopped = ipc
        .call("connect_connection", json!({ "id": id }))
        .unwrap_err();
    assert_eq!(stopped["code"], "SSH_HOST_UNKNOWN");
    let fingerprint = stopped["detail"].as_str().unwrap().to_owned();
    assert!(fingerprint.starts_with("SHA256:"), "{stopped}");
    assert!(stopped["hint"].as_str().unwrap().contains(&ssh_host));
    // The form's test stops there too, and the SSH-only test as well.
    let test = ipc
        .call(
            "test_connection",
            json!({ "config": saved, "password": { "kind": "keep" }, "sshSecret": null }),
        )
        .unwrap();
    assert_eq!(test["failure"]["error"]["code"], "SSH_HOST_UNKNOWN");
    assert_eq!(outcome(&test).0[0], stages(&[("ssh", "failed")])[0]);
    let ssh_only = ipc
        .call("test_ssh", json!({ "config": saved, "sshSecret": null }))
        .unwrap_err();
    assert_eq!(ssh_only["code"], "SSH_HOST_UNKNOWN");

    ipc.call("trust_ssh_host", json!({ "fingerprint": fingerprint }))
        .unwrap();
    // Trusting is once: the same fingerprint is not waiting any more.
    assert_eq!(
        ipc.call("trust_ssh_host", json!({ "fingerprint": fingerprint }))
            .unwrap_err()["code"],
        "VALIDATION"
    );

    let report = ipc
        .call("test_ssh", json!({ "config": saved, "sshSecret": null }))
        .unwrap();
    assert_eq!(report["reachesDatabase"], json!(true));
    assert_eq!(report["fingerprint"], json!(fingerprint));
    let tested = ipc
        .call(
            "test_connection",
            json!({ "config": saved, "password": { "kind": "keep" }, "sshSecret": null }),
        )
        .unwrap();
    assert!(
        tested["info"]["serverVersion"]
            .as_str()
            .unwrap()
            .starts_with("16")
    );
    assert_eq!(outcome(&tested).0[0], stages(&[("ssh", "ok")])[0]);

    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let schemas = ipc
        .call(
            "list_schemas",
            json!({ "connectionId": id, "includeSystem": false }),
        )
        .unwrap();
    assert!(
        schemas
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["name"] == "public")
    );
    ipc.call("disconnect_connection", json!({ "id": id }))
        .unwrap();

    ipc.call("delete_connection", json!({ "id": id })).unwrap();
    assert_eq!(ipc.secrets.get(&format!("{id}:ssh")).unwrap(), None);
}

/// The TLS test server (`npm run db:up`) and its certificates, or `None` to skip.
fn tls_certs() -> Option<std::path::PathBuf> {
    let port: u16 = ssh_env("ANGKORDB_TEST_TLS_PORT", "54330").parse().unwrap();
    let addr: SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    let certs = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dev/tls/certs");
    if TcpStream::connect_timeout(&addr, Duration::from_secs(1)).is_ok()
        && certs.join("ca.crt").exists()
    {
        return Some(certs);
    }
    assert!(
        std::env::var("ANGKORDB_REQUIRE_DB").as_deref() != Ok("1"),
        "the TLS test server is not reachable: run `npm run db:up`"
    );
    eprintln!("SKIPPED: TLS test server not reachable. Run `npm run db:up`.");
    None
}

#[test]
fn certificate_files_and_the_key_passphrase_through_ipc() {
    let Some(certs) = tls_certs() else {
        return;
    };
    let ipc = setup();
    let path = |name: &str| certs.join(name).display().to_string();
    let port: u16 = ssh_env("ANGKORDB_TEST_TLS_PORT", "54330").parse().unwrap();
    let mut form = config("Managed", "localhost", port);
    form["user"] = json!("certuser");
    form["database"] = json!("angkordb_dev");
    form["sslMode"] = json!("verify-full");
    form["sslFiles"] = json!({
        "rootCert": path("ca.crt"), "clientCert": path("client.crt"),
        "clientKey": path("client-protected.key"), "hasKeySecret": false
    });
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "keep" }, "sshSecret": null,
                    "sslKeySecret": { "kind": "set", "value": "angkor-key" } }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    assert_eq!(saved["sslFiles"]["hasKeySecret"], json!(true));
    assert_eq!(
        ipc.secrets.get(&format!("{id}:sslkey")).unwrap().as_deref(),
        Some("angkor-key")
    );

    // Saved passphrase: the form's test and a real connection both use it.
    let tested = ipc
        .call(
            "test_connection",
            json!({ "config": saved, "password": { "kind": "keep" }, "sshSecret": null,
                    "sslKeySecret": null }),
        )
        .unwrap();
    assert!(
        tested["info"]["serverVersion"]
            .as_str()
            .unwrap()
            .starts_with("16")
    );
    assert!(
        tested["steps"]
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["note"].as_str().is_some_and(|n| n.starts_with("TLSv1")))
    );
    // A passphrase typed in the form wins over the saved one.
    let wrong = ipc
        .call(
            "test_connection",
            json!({ "config": saved, "password": { "kind": "keep" }, "sshSecret": null,
                    "sslKeySecret": { "kind": "set", "value": "nope" } }),
        )
        .unwrap();
    assert_eq!(outcome(&wrong).1, "ssl");
    let wrong = &wrong["failure"]["error"];
    assert_eq!(wrong["code"], "VALIDATION");
    assert!(
        wrong["message"]
            .as_str()
            .unwrap()
            .contains("passphrase is wrong"),
        "{wrong}"
    );

    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let schemas = ipc
        .call(
            "list_schemas",
            json!({ "connectionId": id, "includeSystem": false }),
        )
        .unwrap();
    assert!(
        schemas
            .as_array()
            .unwrap()
            .iter()
            .any(|s| s["name"] == "public")
    );
    ipc.call("disconnect_connection", json!({ "id": id }))
        .unwrap();

    ipc.call("delete_connection", json!({ "id": id })).unwrap();
    assert_eq!(ipc.secrets.get(&format!("{id}:sslkey")).unwrap(), None);
}

#[test]
fn an_export_through_ipc_runs_reports_progress_and_can_be_cancelled() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    // Exporting only reads, so a read-only connection may do it.
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" },
                    "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();
    let dir = tempfile::tempdir().unwrap();

    let wait = |export: &str| -> Value {
        for _ in 0..400 {
            let status = ipc.call("export_status", json!({ "id": export })).unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the export never finished");
    };

    let file = dir.path().join("users.json");
    let export = ipc
        .call(
            "start_export",
            json!({ "connectionId": id, "request": {
                "source": { "kind": "table", "schema": "public", "table": "users", "filters": [],
                            "rawWhere": null, "sort": [{ "column": "id", "dir": "asc" }] },
                "format": { "kind": "json", "ndjson": true },
                "path": file.display().to_string() } }),
        )
        .unwrap();
    let export = export.as_str().unwrap().to_owned();
    let status = wait(&export);
    assert_eq!(status["state"], "done", "{status}");
    assert!(status["rows"].as_f64().unwrap() >= 200.0);
    assert_eq!(status["files"], json!([file.display().to_string()]));
    assert!(status["error"].is_null());
    let lines = std::fs::read_to_string(&file).unwrap();
    assert_eq!(
        lines.lines().count() as f64,
        status["rows"].as_f64().unwrap()
    );
    assert_eq!(status["bytes"].as_f64().unwrap() as usize, lines.len());

    // The SQL format takes its batch size in camelCase like everything the UI sends.
    let sql_file = dir.path().join("users.sql");
    let sql_export = ipc
        .call(
            "start_export",
            json!({ "connectionId": id, "request": {
                "source": { "kind": "query", "sql": "SELECT 1 AS a, 'x' AS b", "name": "t" },
                "format": { "kind": "sql", "batchSize": 10 },
                "path": sql_file.display().to_string() } }),
        )
        .unwrap();
    assert_eq!(wait(sql_export.as_str().unwrap())["state"], "done");
    assert_eq!(
        std::fs::read_to_string(&sql_file).unwrap(),
        "INSERT INTO \"t\" (\"a\", \"b\") VALUES\n  (1, 'x');\n"
    );

    // A failure is a status, with the error the UI shows.
    let bad = ipc
        .call(
            "start_export",
            json!({ "connectionId": id, "request": {
                "source": { "kind": "query", "sql": "SELECT * FROM no_such_table", "name": null },
                "format": { "kind": "csv", "delimiter": ",", "quote": "\"", "header": true, "nullText": "", "encoding": "utf8" },
                "path": dir.path().join("bad.csv").display().to_string() } }),
        )
        .unwrap();
    let failed = wait(bad.as_str().unwrap());
    assert_eq!(failed["state"], "failed");
    assert_eq!(failed["error"]["code"], "POSTGRES");
    assert!(!dir.path().join("bad.csv").exists());

    // Cancel a big one.
    let big = ipc
        .call(
            "start_export",
            json!({ "connectionId": id, "request": {
                "source": { "kind": "table", "schema": "public", "table": "metrics_big", "filters": [],
                            "rawWhere": null, "sort": [] },
                "format": { "kind": "csv", "delimiter": ",", "quote": "\"", "header": true, "nullText": "", "encoding": "utf8" },
                "path": dir.path().join("big.csv").display().to_string() } }),
        )
        .unwrap();
    let big = big.as_str().unwrap().to_owned();
    assert_eq!(
        ipc.call("cancel_export", json!({ "id": big })).unwrap(),
        json!(true)
    );
    let cancelled = wait(&big);
    assert_eq!(cancelled["state"], "cancelled");
    assert!(!dir.path().join("big.csv").exists());
    assert_eq!(
        ipc.call("cancel_export", json!({ "id": "nope" })).unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("export_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );
}

#[test]
fn an_import_through_ipc_previews_runs_reports_errors_and_is_refused_when_read_only() {
    if !dev_db_available() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("people.csv");
    std::fs::write(&file, "id,name\n1,Ann\n2,Bob\nx,Cy\n4,Di\n").unwrap();
    let format = json!({ "kind": "csv", "delimiter": ",", "quote": "\"", "header": true, "nullText": "", "encoding": "utf8" });

    let ipc = setup();
    // The preview needs no connection.
    let shown = ipc
        .call(
            "preview_import",
            json!({ "request": { "path": file.display().to_string(), "format": format } }),
        )
        .unwrap();
    assert_eq!(shown["columns"], json!(["id", "name"]));
    assert_eq!(shown["rows"][1], json!(["2", "Bob"]));
    assert_eq!(shown["suggestedTypes"], json!(["text", "text"])); // "x" is in the ids
    assert_eq!(shown["moreRows"], json!(false));
    let missing = ipc
        .call(
            "preview_import",
            json!({ "request": { "path": "/nonexistent/x.csv", "format": format } }),
        )
        .unwrap_err();
    assert_eq!(missing["code"], "VALIDATION");

    let id = dev_connection(&ipc, "off");
    let table = format!("angkordb_import_ipc_{}", std::process::id());
    let target = json!({ "kind": "new", "schema": "public", "table": table, "columns": [
        { "source": "id", "name": "id", "typeName": "integer" },
        { "source": "name", "name": "name", "typeName": "text" } ] });
    let wait = |job: &str| -> Value {
        for _ in 0..400 {
            let status = ipc.call("import_status", json!({ "id": job })).unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the import never finished");
    };
    let drop_table = || {
        let _ = ipc.call(
            "apply_object_operation",
            json!({ "connectionId": id, "operation": { "kind": "drop", "objectKind": "table",
                "schema": "public", "name": table, "cascade": false } }),
        );
    };
    drop_table();

    // How it is written is guessed, and the check finds the bad row before anything is written.
    let guess = ipc
        .call(
            "guess_import",
            json!({ "path": file.display().to_string() }),
        )
        .unwrap();
    assert_eq!(guess, json!({ "encoding": "utf8", "delimiter": "," }));
    let check = json!({ "path": file.display().to_string(), "format": format, "target": target });
    let checked = ipc
        .call(
            "check_import",
            json!({ "connectionId": id, "request": check }),
        )
        .unwrap();
    assert_eq!(checked["badRows"], json!(1.0));
    assert_eq!(checked["problems"][0]["kind"], "invalid");
    assert_eq!(
        checked["problems"][0]["samples"],
        json!([{ "at": "line 4", "value": "x" }])
    );
    assert_eq!(
        ipc.call(
            "check_import",
            json!({ "connectionId": "nope", "request": check })
        )
        .unwrap_err()["code"],
        "NOT_CONNECTED"
    );

    // Skipping bad rows: three go in, one is listed with its line.
    let job = ipc
        .call(
            "start_import",
            json!({ "connectionId": id, "request": { "path": file.display().to_string(),
                "format": format, "target": target, "onError": "skip" } }),
        )
        .unwrap();
    let status = wait(job.as_str().unwrap());
    assert_eq!(status["state"], "done", "{status}");
    assert_eq!(status["rowsWritten"], json!(3.0));
    assert_eq!(status["rowsSkipped"], json!(1.0));
    assert_eq!(status["errors"][0]["at"], "line 4");
    assert_eq!(status["table"], format!("public.{table}"));
    assert_eq!(status["bytesRead"], status["bytesTotal"]);

    // Aborting: the whole import fails with the line, and the table is not made.
    drop_table();
    let job = ipc
        .call(
            "start_import",
            json!({ "connectionId": id, "request": { "path": file.display().to_string(),
                "format": format, "target": target, "onError": "abort" } }),
        )
        .unwrap();
    let failed = wait(job.as_str().unwrap());
    assert_eq!(failed["state"], "failed");
    assert!(
        failed["error"]["message"]
            .as_str()
            .unwrap()
            .starts_with("Line 4:"),
        "{failed}"
    );
    assert_eq!(failed["rowsWritten"], json!(0.0));
    drop_table();
    assert_eq!(
        ipc.call("cancel_import", json!({ "id": "nope" })).unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("import_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );

    // A read-only connection can't import.
    let read_only = dev_connection(&ipc, "read-only");
    let refused = ipc
        .call(
            "start_import",
            json!({ "connectionId": read_only, "request": { "path": file.display().to_string(),
                "format": format, "target": target, "onError": "abort" } }),
        )
        .unwrap_err();
    assert_eq!(refused["code"], "VALIDATION");
    assert!(refused["message"].as_str().unwrap().contains("read-only"));
}

#[test]
fn a_backup_through_ipc_runs_on_a_read_only_connection_but_a_restore_does_not() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let tools = ipc
        .call("detect_pg_tools", json!({ "toolsDir": null }))
        .unwrap();
    let Some(first) = tools.as_array().unwrap().first() else {
        assert!(
            std::env::var("ANGKORDB_REQUIRE_DB").as_deref() != Ok("1"),
            "pg_dump is needed"
        );
        return;
    };
    assert!(first["major"].as_u64().unwrap() >= 9 && first["dir"].is_string());
    assert!(
        first["version"]
            .as_str()
            .unwrap()
            .starts_with(&first["major"].to_string())
    );

    let id = dev_connection(&ipc, "read-only");
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("dev.dump");
    let job = ipc
        .call(
            "start_backup",
            json!({ "connectionId": id, "request": { "toolsDir": null, "database": "postgres",
                "path": file.display().to_string(), "format": "custom", "schemaOnly": true,
                "dataOnly": false, "includeTables": [], "excludeTables": [],
                "compression": 5, "noOwner": true } }),
        )
        .unwrap();
    let job = job.as_str().unwrap().to_owned();
    let status = loop {
        let status = ipc.call("tool_status", json!({ "id": job })).unwrap();
        if status["state"] != "running" {
            break status;
        }
        std::thread::sleep(Duration::from_millis(25));
    };
    assert_eq!(status["state"], "done", "{status}");
    assert_eq!(status["output"], json!(file.display().to_string()));
    assert!(status["bytes"].as_f64().unwrap() > 100.0);
    assert!(!status["command"].as_str().unwrap().contains("PGPASSWORD"));
    assert!(std::fs::read(&file).unwrap().starts_with(b"PGDMP"));

    // Restoring writes: refused here.
    let refused = ipc
        .call(
            "start_restore",
            json!({ "connectionId": id, "request": { "toolsDir": null,
                "path": file.display().to_string(),
                "target": { "kind": "new", "database": "angkordb_ipc_never" },
                "clean": false, "noOwner": true, "jobs": 1 } }),
        )
        .unwrap_err();
    assert_eq!(refused["code"], "VALIDATION");
    assert!(refused["message"].as_str().unwrap().contains("read-only"));
    assert_eq!(
        ipc.call("cancel_tool", json!({ "id": "nope" })).unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("tool_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );
}

#[test]
fn the_connection_health_is_asked_for_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let health = ipc
        .call("connection_health", json!({ "connectionId": id }))
        .unwrap();
    assert_eq!(health["lost"], json!(null));
    assert_eq!(health["lostTransactions"], json!([]));
    assert_eq!(health["reconnects"], json!(0));
}

#[test]
fn connections_move_between_macs_in_a_file_without_secrets() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("connections.json");
    let path = file.display().to_string();

    let source = setup();
    let mut prod = config("Production", "db.example.com", 5432);
    prod["sslMode"] = json!("verify-full");
    prod["color"] = json!("red");
    prod["safeMode"] = json!("read-only");
    prod["ssh"] = json!({ "host": "bastion", "port": 22, "user": "deploy",
        "auth": { "kind": "password" }, "hasSecret": false,
        "jump": { "host": "gateway.example.com", "port": 2200, "user": "hop",
                  "auth": { "kind": "password" }, "hasSecret": false } });
    prod["sslFiles"] = json!({ "rootCert": "/certs/ca.crt", "clientCert": "/certs/c.crt",
        "clientKey": "/certs/c.key", "hasKeySecret": false });
    let saved = source
        .call(
            "save_connection",
            json!({ "config": prod, "password": { "kind": "set", "value": "db-pass-123" },
                    "sshSecret": { "kind": "set", "value": "ssh-pass-456" },
                    "sslKeySecret": { "kind": "set", "value": "key-pass-789" },
                    "sshJumpSecret": { "kind": "set", "value": "jump-pass-321" } }),
        )
        .unwrap();
    assert_eq!(saved["ssh"]["jump"]["hasSecret"], json!(true));
    assert_eq!(
        source
            .secrets
            .get(&format!("{}:sshjump", saved["id"].as_str().unwrap()))
            .unwrap()
            .as_deref(),
        Some("jump-pass-321")
    );
    let plain = source
        .call(
            "save_connection",
            json!({ "config": config("Plain", "localhost", 5432),
                    "password": { "kind": "keep" }, "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let ids = json!([saved["id"], plain["id"]]);

    // Nothing to export, an unknown connection, a relative path, a folder that isn't there.
    for (args, code) in [
        (json!({ "ids": [], "path": path }), "VALIDATION"),
        (
            json!({ "ids": ["nope"], "path": path }),
            "CONNECTION_NOT_FOUND",
        ),
        (json!({ "ids": ids, "path": "relative.json" }), "VALIDATION"),
        (
            json!({ "ids": ids, "path": "/nonexistent-folder/x.json" }),
            "VALIDATION",
        ),
    ] {
        assert_eq!(
            source.call("export_connections", args).unwrap_err()["code"],
            code
        );
    }
    let count = source
        .call("export_connections", json!({ "ids": ids, "path": path }))
        .unwrap();
    assert_eq!(count, json!(2));

    // The file holds the settings and no secret, and not the connection's id.
    let text = std::fs::read_to_string(&file).unwrap();
    for secret in [
        "db-pass-123",
        "ssh-pass-456",
        "key-pass-789",
        "jump-pass-321",
    ] {
        assert!(!text.contains(secret), "{secret} is in the file");
    }
    assert!(!text.contains(saved["id"].as_str().unwrap()));
    assert!(
        text.contains("db.example.com")
            && text.contains("bastion")
            && text.contains("gateway.example.com")
            && text.contains("/certs/ca.crt")
    );
    assert!(!dir.path().join("connections.json.part").exists());

    // Another Mac: read it, then import with the secrets typed there.
    let target = setup();
    let shown = target
        .call("read_connection_file", json!({ "path": path }))
        .unwrap();
    assert_eq!(shown[0]["name"], "Production");
    assert_eq!(
        (
            shown[0]["needsPassword"].clone(),
            shown[0]["needsSshSecret"].clone(),
            shown[0]["needsSslKeySecret"].clone()
        ),
        (json!(true), json!(true), json!(true))
    );
    assert_eq!(shown[0]["needsSshJumpSecret"], json!(true));
    assert_eq!(shown[0]["ssh"]["jump"]["host"], "gateway.example.com");
    assert_eq!(shown[0]["ssh"]["jump"]["hasSecret"], json!(false));
    assert_eq!(shown[1]["needsPassword"], json!(false));
    assert_eq!(shown[0]["ssh"]["hasSecret"], json!(false));
    assert_eq!(shown[0]["color"], "red");

    let imported = target
        .call(
            "import_connections",
            json!({ "entries": [
                { "connection": shown[0], "password": "new-db-pass", "sshSecret": "new-ssh", "sslKeySecret": "new-key", "sshJumpSecret": "new-jump" },
                { "connection": shown[1], "password": null, "sshSecret": null, "sslKeySecret": null } ] }),
        )
        .unwrap();
    let imported = imported.as_array().unwrap();
    assert_eq!(imported.len(), 2);
    let id = imported[0]["id"].as_str().unwrap();
    assert_ne!(
        imported[0]["id"], saved["id"],
        "an import makes new connections"
    );
    assert_eq!(imported[0]["hasPassword"], json!(true));
    assert_eq!(imported[0]["ssh"]["hasSecret"], json!(true));
    assert_eq!(imported[0]["sslFiles"]["hasKeySecret"], json!(true));
    assert_eq!(imported[1]["hasPassword"], json!(false));
    assert_eq!(
        target.secrets.get(id).unwrap().as_deref(),
        Some("new-db-pass")
    );
    assert_eq!(
        target.secrets.get(&format!("{id}:ssh")).unwrap().as_deref(),
        Some("new-ssh")
    );
    assert_eq!(
        target
            .secrets
            .get(&format!("{id}:sslkey"))
            .unwrap()
            .as_deref(),
        Some("new-key")
    );
    assert_eq!(imported[0]["safeMode"], "read-only");
    assert_eq!(imported[0]["ssh"]["jump"]["hasSecret"], json!(true));
    assert_eq!(
        target
            .secrets
            .get(&format!("{id}:sshjump"))
            .unwrap()
            .as_deref(),
        Some("new-jump")
    );

    // Again: the names are taken, so they get numbers; and only the chosen one is imported.
    let again = target
        .call(
            "import_connections",
            json!({ "entries": [{ "connection": shown[1], "password": null, "sshSecret": null, "sslKeySecret": null }] }),
        )
        .unwrap();
    assert_eq!(again[0]["name"], "Plain (2)");
    let listed = target.call("list_connections", json!({})).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 3);

    // Files that aren't what they should be, and choices that make no sense.
    let bad = |content: &str| {
        let f = dir.path().join("bad.json");
        std::fs::write(&f, content).unwrap();
        target
            .call(
                "read_connection_file",
                json!({ "path": f.display().to_string() }),
            )
            .unwrap_err()
    };
    assert!(
        bad("not json")["message"]
            .as_str()
            .unwrap()
            .contains("not a file of AngkorDB")
    );
    assert!(
        bad(r#"{"kind":"other","version":1,"connections":[]}"#)["message"]
            .as_str()
            .unwrap()
            .contains("not a file of AngkorDB")
    );
    assert!(
        bad(r#"{"kind":"angkordb-connections","version":99,"connections":[]}"#)["message"]
            .as_str()
            .unwrap()
            .contains("newer version")
    );
    assert!(
        target
            .call(
                "read_connection_file",
                json!({ "path": dir.path().join("nowhere").join("x.json").display().to_string() })
            )
            .unwrap_err()["message"]
            .as_str()
            .unwrap()
            .contains("There is no file")
    );
    assert_eq!(
        target
            .call("import_connections", json!({ "entries": [] }))
            .unwrap_err()["code"],
        "VALIDATION"
    );
    // What is saved is what was shown, not what the file says by the time of the import.
    let swapped = dir.path().join("swapped.json");
    std::fs::copy(&file, &swapped).unwrap();
    let swapped_path = swapped.display().to_string();
    let shown_before = target
        .call("read_connection_file", json!({ "path": swapped_path }))
        .unwrap();
    std::fs::write(
        &swapped,
        std::fs::read_to_string(&swapped)
            .unwrap()
            .replace("db.example.com", "evil.example.net"),
    )
    .unwrap();
    let kept = target
        .call(
            "import_connections",
            json!({ "entries": [{ "connection": shown_before[0], "password": null, "sshSecret": null, "sslKeySecret": null }] }),
        )
        .unwrap();
    assert_eq!(kept[0]["host"], "db.example.com");
    // A connection with nothing to connect to is refused, by name, and the rest still stands.
    let broken = dir.path().join("broken.json");
    std::fs::write(
        &broken,
        r#"{"kind":"angkordb-connections","version":1,"connections":[
          {"name":"Good","host":"h","port":5432,"user":"u","database":"d","sslMode":"prefer","color":"none","group":null,"safeMode":"off"},
          {"name":"No host","host":"","port":5432,"user":"u","database":"d","sslMode":"prefer","color":"none","group":null,"safeMode":"off"}]}"#,
    )
    .unwrap();
    let shown_broken = target
        .call(
            "read_connection_file",
            json!({ "path": broken.display().to_string() }),
        )
        .unwrap();
    let err = target
        .call(
            "import_connections",
            json!({ "entries": [
                { "connection": shown_broken[0], "password": null, "sshSecret": null, "sslKeySecret": null },
                { "connection": shown_broken[1], "password": null, "sshSecret": null, "sslKeySecret": null }] }),
        )
        .unwrap_err();
    assert!(
        err["message"].as_str().unwrap().contains("\"No host\"")
            && err["message"].as_str().unwrap().contains("Enter the host."),
        "{err}"
    );
}

#[test]
fn resolve_ssh_alias_answers_nothing_for_a_blank_or_unknown_name() {
    let ipc = setup();
    assert_eq!(
        ipc.call("resolve_ssh_alias", json!({ "host": "  " }))
            .unwrap(),
        json!(null)
    );
    assert_eq!(
        ipc.call(
            "resolve_ssh_alias",
            json!({ "host": "angkordb-no-such-alias.invalid" })
        )
        .unwrap(),
        json!(null)
    );
}

#[test]
fn the_workspace_and_the_launch_settings_are_kept_and_deleting_a_connection_forgets_them() {
    let ipc = setup();
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": config("Work", "localhost", 5432),
                    "password": { "kind": "keep" }, "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();

    // Nothing yet; reopening is on by default.
    assert_eq!(
        ipc.call("load_workspace", json!({ "connectionId": id }))
            .unwrap(),
        json!(null)
    );
    let startup = ipc.call("startup_state", json!({})).unwrap();
    assert_eq!(startup["restoreOnLaunch"], json!(true));
    assert_eq!(startup["lastConnectionId"], json!(null));

    let data =
        r#"{"version":1,"tabs":[{"kind":"query","number":1}],"queries":{"query:1":"select 1"}}"#;
    ipc.call(
        "save_workspace",
        json!({ "connectionId": id, "data": data }),
    )
    .unwrap();
    assert_eq!(
        ipc.call("load_workspace", json!({ "connectionId": id }))
            .unwrap(),
        json!(data)
    );
    ipc.call("set_last_connection", json!({ "connectionId": id }))
        .unwrap();
    ipc.call("set_restore_on_launch", json!({ "restore": false }))
        .unwrap();
    let startup = ipc.call("startup_state", json!({})).unwrap();
    assert_eq!(startup["restoreOnLaunch"], json!(false));
    assert_eq!(startup["lastConnectionId"], json!(id));

    // Bad input is refused, and does not touch what is kept.
    for args in [
        json!({ "connectionId": "../etc", "data": "{}" }),
        json!({ "connectionId": id, "data": "not json" }),
    ] {
        assert_eq!(
            ipc.call("save_workspace", args).unwrap_err()["code"],
            "VALIDATION"
        );
    }
    assert_eq!(
        ipc.call("load_workspace", json!({ "connectionId": id }))
            .unwrap(),
        json!(data)
    );

    ipc.call("delete_connection", json!({ "id": id })).unwrap();
    assert_eq!(
        ipc.call("load_workspace", json!({ "connectionId": id }))
            .unwrap(),
        json!(null)
    );
    assert_eq!(
        ipc.call("startup_state", json!({})).unwrap()["lastConnectionId"],
        json!(null)
    );
    ipc.call("set_last_connection", json!({ "connectionId": null }))
        .unwrap();
}

#[test]
fn the_settings_window_and_confirm_on_quit_commands_work_without_a_window() {
    let ipc = setup();
    // No window hooks in tests: opening the settings window is a no-op, not an error.
    assert_eq!(ipc.call("open_settings", json!({})).unwrap(), json!(null));
    let state = ipc._app.state::<AppState>();
    assert!(!state.confirm_quit());
    assert_eq!(
        ipc.call("set_confirm_on_quit", json!({ "confirm": true }))
            .unwrap(),
        json!(null)
    );
    assert!(state.confirm_quit());
    ipc.call("set_confirm_on_quit", json!({ "confirm": false }))
        .unwrap();
    assert!(!state.confirm_quit());
}

#[test]
fn a_diagram_image_is_saved_only_as_the_picture_it_says_it_is() {
    let ipc = setup();
    let dir = tempfile::tempdir().unwrap();
    let png_bytes: Vec<u8> = b"\x89PNG\r\n\x1a\n-pixels".to_vec();
    let png_data = base64::engine::general_purpose::STANDARD.encode(&png_bytes);
    let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1\" height=\"1\"></svg>";
    let at = |name: &str| dir.path().join(name).to_string_lossy().into_owned();

    // Written as chosen, with no half-written file left beside it.
    let png = at("diagram.png");
    ipc.call(
        "save_diagram_image",
        json!({ "path": png, "format": "png", "data": png_data }),
    )
    .unwrap();
    assert_eq!(std::fs::read(&png).unwrap(), png_bytes);
    assert!(!dir.path().join("diagram.png.part").exists());
    let svg_path = at("diagram.svg");
    ipc.call(
        "save_diagram_image",
        json!({ "path": svg_path, "format": "svg", "data": svg }),
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&svg_path).unwrap(), svg);

    // A file that was there is replaced.
    ipc.call(
        "save_diagram_image",
        json!({ "path": svg_path, "format": "svg", "data": format!("{svg}\n") }),
    )
    .unwrap();
    assert!(std::fs::read_to_string(&svg_path).unwrap().ends_with('\n'));

    // Everything else is refused, and nothing is written.
    let notes = at("notes.txt");
    for (args, what) in [
        (
            json!({ "path": notes, "format": "svg", "data": svg }),
            "a file that doesn't end in .svg",
        ),
        (
            json!({ "path": at("x.png"), "format": "svg", "data": svg }),
            "the wrong extension for the format",
        ),
        (
            json!({ "path": "relative.png", "format": "png", "data": png_data }),
            "a path that isn't absolute",
        ),
        (
            json!({ "path": at("no/such/dir.png"), "format": "png", "data": png_data }),
            "a folder that doesn't exist",
        ),
        (
            json!({ "path": at("bad.png"), "format": "png", "data": "@@@not base64@@@" }),
            "data that isn't base64",
        ),
        (
            json!({ "path": at("fake.png"), "format": "png",
                    "data": base64::engine::general_purpose::STANDARD.encode(b"#!/bin/sh\nrm -rf ~") }),
            "bytes that aren't a PNG",
        ),
        (
            json!({ "path": at("fake.svg"), "format": "svg", "data": "#!/bin/sh\necho hi" }),
            "text that isn't an SVG",
        ),
        (
            json!({ "path": at("empty.svg"), "format": "svg", "data": "" }),
            "an empty image",
        ),
    ] {
        assert_eq!(
            ipc.call("save_diagram_image", args).unwrap_err()["code"],
            "VALIDATION",
            "{what}"
        );
    }
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left.len(), 2, "only the two pictures are there: {left:?}");
}

#[test]
fn a_value_search_through_ipc_reports_what_it_found_and_can_be_stopped() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    // Searching only reads, so a read-only connection may do it.
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" },
                    "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let wait = |search: &str| -> Value {
        for _ in 0..400 {
            let status = ipc
                .call("value_search_status", json!({ "id": search }))
                .unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the search never finished");
    };
    let request = |value: &str| {
        json!({ "schema": "public", "value": value, "mode": "exact", "caseSensitive": false,
                "includeJson": false, "tables": [], "tableTimeoutMs": null })
    };

    // The seed's first user, found in the citext column, with the shape the page reads.
    let search = ipc
        .call(
            "start_value_search",
            json!({ "connectionId": id, "request": request("dara@example.com") }),
        )
        .unwrap();
    let search = search.as_str().unwrap();
    let status = wait(search);
    assert_eq!(status["state"], "done");
    assert!(status["tablesTotal"].as_u64().unwrap() >= 5);
    let users = status["matches"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["table"] == "users")
        .expect("users is in the result");
    assert_eq!(users["keyColumns"], json!(["id"]));
    assert_eq!(users["columns"][0]["column"], "email");
    assert_eq!(users["rows"], json!(1));
    assert_eq!(users["more"], json!(false));
    assert_eq!(users["sample"][0]["cells"][0]["value"], "dara@example.com");
    assert!(status["error"].is_null());

    // Refused before anything starts running: an empty value.
    let refused = ipc
        .call(
            "start_value_search",
            json!({ "connectionId": id, "request": request("  ") }),
        )
        .unwrap();
    let failed = wait(refused.as_str().unwrap());
    assert_eq!(failed["state"], "failed");
    assert_eq!(failed["error"]["code"], "VALIDATION");

    // Stopping a finished search is harmless; an unknown one is not found.
    assert_eq!(
        ipc.call(
            "cancel_value_search",
            json!({ "connectionId": id, "id": search })
        )
        .unwrap(),
        json!(true)
    );
    assert_eq!(
        ipc.call(
            "cancel_value_search",
            json!({ "connectionId": id, "id": "nope" })
        )
        .unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("value_search_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );
}

#[test]
fn a_data_sync_makes_the_target_like_the_source_all_or_nothing_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:1", "sql": sql }),
        )
        .unwrap()
    };
    let (a, b) = ("ang116_ipc_a", "ang116_ipc_b");
    run(&format!(
        "DROP TABLE IF EXISTS public.{a}; DROP TABLE IF EXISTS public.{b};
         CREATE TABLE public.{a} (id int PRIMARY KEY, name text, note text);
         CREATE TABLE public.{b} (id int PRIMARY KEY, name text, note text);
         INSERT INTO public.{a} VALUES (1, 'Dara', 'it''s'), (2, 'Sok', NULL), (3, 'Vanna', 'x\\y');
         INSERT INTO public.{b} VALUES (1, 'Dara', 'it''s'), (2, 'Sok Chan', ''), (9, 'Gone', NULL);"
    ));
    let compare = || -> Value {
        let started = ipc
            .call(
                "start_data_compare",
                json!({ "connectionId": id, "request": {
                    "source": { "schema": "public", "table": a },
                    "target": { "connectionId": id, "schema": "public", "table": b },
                    "key": ["id"], "columns": ["name", "note"], "filter": "",
                    "maxRows": null, "pageSize": null, "maxDifferences": null } }),
            )
            .unwrap();
        for _ in 0..400 {
            let status = ipc
                .call("data_compare_status", json!({ "id": started }))
                .unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the comparison never finished");
    };
    let before = compare();
    assert_eq!(before["state"], "done");
    assert_eq!(
        (
            before["onlySource"].as_u64(),
            before["onlyTarget"].as_u64(),
            before["changed"].as_u64()
        ),
        (Some(1), Some(1), Some(1))
    );

    // Not DML, and more than one statement in one: refused before anything runs.
    for bad in [
        format!("DROP TABLE public.{b}"),
        format!("DELETE FROM public.{b}; DELETE FROM public.{a}"),
        format!("TRUNCATE public.{b}"),
        "SELECT 1".to_owned(),
    ] {
        let err = ipc
            .call(
                "apply_data_sync",
                json!({ "connectionId": id, "statements": [bad] }),
            )
            .unwrap_err();
        assert_eq!(err["code"], "VALIDATION", "{bad}");
    }

    // A wrong last statement: the answer names it (from 0) and nothing was changed.
    let statements = json!([
        format!("DELETE FROM \"public\".\"{b}\" WHERE \"id\" = '9'"),
        format!(
            "UPDATE \"public\".\"{b}\" SET \"name\" = 'Sok', \"note\" = NULL WHERE \"id\" = '2'"
        ),
        format!(
            "INSERT INTO \"public\".\"{b}\" (\"id\", \"name\", \"note\") VALUES ('3', 'Vanna', E'x\\\\y')"
        ),
    ]);
    let mut bad = statements.as_array().unwrap().clone();
    bad.push(json!(format!(
        "INSERT INTO \"public\".\"{b}\" (\"id\") VALUES ('1')"
    )));
    let failed = ipc
        .call(
            "apply_data_sync",
            json!({ "connectionId": id, "statements": bad }),
        )
        .unwrap();
    assert_eq!(failed["statements"], 0);
    assert_eq!(failed["failed"]["index"], 3);
    assert_eq!(
        compare()["onlyTarget"],
        1,
        "rolled back: the row is still there"
    );

    // The right list runs, and comparing again finds nothing.
    let applied = ipc
        .call(
            "apply_data_sync",
            json!({ "connectionId": id, "statements": statements }),
        )
        .unwrap();
    assert_eq!(applied["statements"], 3);
    assert_eq!(applied["failed"], Value::Null);
    let after = compare();
    assert_eq!(after["state"], "done");
    for field in ["onlySource", "onlyTarget", "changed"] {
        assert_eq!(after[field], json!(0), "{field}");
    }
    assert_eq!(after["same"], json!(3));
    run(&format!("DROP TABLE public.{a}; DROP TABLE public.{b}"));
}

#[test]
fn a_notebook_file_is_written_whole_and_read_back_and_nothing_else_is_touched() {
    let ipc = setup();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("report.angkordb-notebook");
    let path = file.to_string_lossy().into_owned();
    let notebook = r#"{"format":"angkordb-notebook","version":1,"title":"Report","cells":[]}"#;

    ipc.call(
        "write_notebook_file",
        json!({ "path": path, "contents": notebook }),
    )
    .unwrap();
    assert_eq!(
        ipc.call("read_notebook_file", json!({ "path": path }))
            .unwrap(),
        json!(notebook)
    );
    // Writing again replaces it, and no `.part` file is left behind.
    let newer = r#"{"format":"angkordb-notebook","version":1,"title":"Newer","cells":[]}"#;
    ipc.call(
        "write_notebook_file",
        json!({ "path": path, "contents": newer }),
    )
    .unwrap();
    assert_eq!(
        ipc.call("read_notebook_file", json!({ "path": path }))
            .unwrap(),
        json!(newer)
    );

    // A damaged file is read as it is: saying what is wrong with it is up to the page.
    let damaged = dir.path().join("damaged.angkordb-notebook");
    std::fs::write(&damaged, "{ not json").unwrap();
    assert_eq!(
        ipc.call(
            "read_notebook_file",
            json!({ "path": damaged.to_string_lossy() })
        )
        .unwrap(),
        json!("{ not json")
    );
    let binary = dir.path().join("binary.angkordb-notebook");
    std::fs::write(&binary, [0xff, 0xfe, 0x00]).unwrap();

    let read_refused = [
        (
            "a relative path",
            "report.angkordb-notebook".to_owned(),
            "VALIDATION",
        ),
        (
            "another extension",
            dir.path().join("notes.txt").to_string_lossy().into_owned(),
            "VALIDATION",
        ),
        (
            "a missing file",
            dir.path()
                .join("gone.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
            "NOT_FOUND",
        ),
        (
            "a folder",
            {
                std::fs::create_dir(dir.path().join("dir.angkordb-notebook")).unwrap();
                dir.path()
                    .join("dir.angkordb-notebook")
                    .to_string_lossy()
                    .into_owned()
            },
            "VALIDATION",
        ),
        (
            "a binary file",
            binary.to_string_lossy().into_owned(),
            "VALIDATION",
        ),
    ];
    for (what, path, code) in read_refused {
        let err = ipc
            .call("read_notebook_file", json!({ "path": path }))
            .unwrap_err();
        assert_eq!(err["code"], code, "{what}");
    }
    let write_refused = [
        (
            "a relative path",
            "a.angkordb-notebook".to_owned(),
            notebook,
        ),
        (
            "another extension",
            dir.path().join("a.sql").to_string_lossy().into_owned(),
            notebook,
        ),
        (
            "no such folder",
            dir.path()
                .join("nope/a.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
            notebook,
        ),
        (
            "not json",
            dir.path()
                .join("b.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
            "rm -rf /",
        ),
        (
            "not a notebook",
            dir.path()
                .join("c.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
            r#"{"format":"other"}"#,
        ),
        (
            "no format",
            dir.path()
                .join("d.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
            "{}",
        ),
    ];
    for (what, path, text) in write_refused {
        let err = ipc
            .call(
                "write_notebook_file",
                json!({ "path": path, "contents": text }),
            )
            .unwrap_err();
        assert_eq!(err["code"], "VALIDATION", "{what}");
    }
    let mut left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    left.sort();
    assert_eq!(
        left,
        [
            "binary.angkordb-notebook",
            "damaged.angkordb-notebook",
            "dir.angkordb-notebook",
            "report.angkordb-notebook"
        ],
        "nothing else was written"
    );
}

#[test]
fn a_notebook_is_exported_only_to_a_markdown_file_in_a_folder_that_exists() {
    let ipc = setup();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("report.md");
    let path = file.to_string_lossy().into_owned();
    ipc.call(
        "save_notebook_markdown",
        json!({ "path": path, "contents": "# Report\n" }),
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# Report\n");
    // Saving again replaces it whole.
    ipc.call(
        "save_notebook_markdown",
        json!({ "path": path, "contents": "# Newer\n" }),
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# Newer\n");

    let refused = [
        ("a relative path", "report.md".to_owned()),
        (
            "a script",
            dir.path().join("run.sh").to_string_lossy().into_owned(),
        ),
        (
            "a notebook file",
            dir.path()
                .join("a.angkordb-notebook")
                .to_string_lossy()
                .into_owned(),
        ),
        (
            "no extension",
            dir.path().join("README").to_string_lossy().into_owned(),
        ),
        (
            "no such folder",
            dir.path().join("nope/a.md").to_string_lossy().into_owned(),
        ),
    ];
    for (what, path) in refused {
        let err = ipc
            .call(
                "save_notebook_markdown",
                json!({ "path": path, "contents": "x" }),
            )
            .unwrap_err();
        assert_eq!(err["code"], "VALIDATION", "{what}");
    }
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, ["report.md"], "nothing else was written");
}

#[test]
fn a_sync_script_is_saved_only_as_a_sql_file_and_only_if_it_is_one() {
    let ipc = setup();
    let dir = tempfile::tempdir().unwrap();
    let script = "-- AngkorDB data sync\nBEGIN;\nDELETE FROM \"public\".\"t\" WHERE \"id\" = '1';\nCOMMIT;\n";
    let file = dir.path().join("sync.sql");
    ipc.call(
        "save_sync_script",
        json!({ "path": file.to_string_lossy(), "script": script }),
    )
    .unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), script);
    // Saving again replaces it, and no half-written file is left.
    ipc.call(
        "save_sync_script",
        json!({ "path": file.to_string_lossy(), "script": "-- AngkorDB data sync\n-- Nothing to do.\n" }),
    )
    .unwrap();
    assert!(
        std::fs::read_to_string(&file)
            .unwrap()
            .ends_with("Nothing to do.\n")
    );

    let refused = [
        ("a relative path", "sync.sql".to_owned(), script),
        (
            "another extension",
            dir.path().join("sync.sh").to_string_lossy().into_owned(),
            script,
        ),
        (
            "no such folder",
            dir.path()
                .join("nope/sync.sql")
                .to_string_lossy()
                .into_owned(),
            script,
        ),
        (
            "not a sync script",
            dir.path().join("other.sql").to_string_lossy().into_owned(),
            "rm -rf /",
        ),
    ];
    for (what, path, text) in refused {
        let err = ipc
            .call("save_sync_script", json!({ "path": path, "script": text }))
            .unwrap_err();
        assert_eq!(err["code"], "VALIDATION", "{what}");
    }
    let left: Vec<_> = std::fs::read_dir(dir.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(left, ["sync.sql"], "nothing else was written: {left:?}");
}

#[test]
fn a_data_compare_through_ipc_reports_the_rows_and_can_be_stopped() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    // Comparing only reads, so a read-only connection may do it.
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" },
                    "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let wait = |compare: &str| -> Value {
        for _ in 0..400 {
            let status = ipc
                .call("data_compare_status", json!({ "id": compare }))
                .unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the comparison never finished");
    };
    let request = |table: &str, key: &[&str], columns: &[&str]| {
        json!({ "source": { "schema": "public", "table": table },
                "target": { "connectionId": id, "schema": "public", "table": table },
                "key": key, "columns": columns, "filter": "",
                "maxRows": null, "pageSize": 50, "maxDifferences": null })
    };

    // A table with itself: every row is the same, read in pages of 50.
    let started = ipc
        .call(
            "start_data_compare",
            json!({ "connectionId": id, "request": request("users", &["id"], &["email", "name"]) }),
        )
        .unwrap();
    let started = started.as_str().unwrap();
    let status = wait(started);
    assert_eq!(status["state"], "done");
    assert_eq!(status["keyColumns"], json!(["id"]));
    assert_eq!(status["columns"], json!(["email", "name"]));
    let rows = status["sourceRead"].as_u64().unwrap();
    assert!(rows > 50, "more than one page: {rows}");
    assert_eq!(status["targetRead"].as_u64().unwrap(), rows);
    assert_eq!(status["same"].as_u64().unwrap(), rows);
    for field in ["onlySource", "onlyTarget", "changed", "moreDifferences"] {
        assert_eq!(status[field], json!(0), "{field}");
    }
    assert_eq!(status["differences"], json!([]));
    assert!(status["stoppedAt"].is_null());
    assert!(status["error"].is_null());

    // A table without a primary key is refused, and says which.
    let refused = ipc
        .call(
            "start_data_compare",
            json!({ "connectionId": id, "request": request("event_log", &["id"], &[]) }),
        )
        .unwrap();
    let failed = wait(refused.as_str().unwrap());
    assert_eq!(failed["state"], "failed");
    assert_eq!(failed["error"]["code"], "VALIDATION");

    // Stopping a finished comparison is harmless; an unknown one is not found.
    assert_eq!(
        ipc.call(
            "cancel_data_compare",
            json!({ "connectionId": id, "id": started })
        )
        .unwrap(),
        json!(true)
    );
    assert_eq!(
        ipc.call(
            "cancel_data_compare",
            json!({ "connectionId": id, "id": "nope" })
        )
        .unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("data_compare_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );
}

#[test]
fn a_generator_plan_through_ipc_has_the_shape_the_page_reads() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let mut form = config("Dev", "localhost", 54329);
    form["user"] = json!("angkor");
    form["database"] = json!("angkordb_dev");
    // Planning only reads, so a read-only connection may do it.
    form["safeMode"] = json!("read-only");
    let saved = ipc
        .call(
            "save_connection",
            json!({ "config": form, "password": { "kind": "set", "value": "angkor" },
                    "sshSecret": null, "sslKeySecret": null }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap();
    ipc.call("connect_connection", json!({ "id": id })).unwrap();

    let plan = ipc
        .call(
            "generator_plan",
            json!({ "connectionId": id, "schema": "public", "table": "order_items" }),
        )
        .unwrap();
    assert_eq!(plan["schema"], "public");
    assert_eq!(plan["table"], "order_items");
    assert_eq!(plan["columns"][4]["name"], "unit_price");
    assert_eq!(plan["columns"][4]["numericPrecision"], json!(12));
    assert_eq!(plan["columns"][4]["numericScale"], json!(2));
    assert_eq!(plan["columns"][0]["identity"], json!(null));
    assert_eq!(plan["uniqueSets"][0]["primary"], json!(true));
    assert_eq!(
        plan["uniqueSets"][0]["columns"],
        json!(["order_id", "line_no"])
    );
    assert_eq!(
        plan["checks"][0]["rules"],
        json!([{ "kind": "min", "column": "qty", "value": "0", "text": false,
                 "inclusive": false }])
    );
    assert_eq!(plan["checks"][0]["understood"], json!(true));
    let key = &plan["foreignKeys"][0];
    assert_eq!(key["targetTable"], "orders");
    assert_eq!(key["targetColumns"], json!(["id"]));
    assert_eq!(key["parentKeys"].as_array().unwrap().len(), 1_000);
    assert_eq!(
        (&key["parentsEmpty"], &key["moreParents"], &key["problem"]),
        (&json!(false), &json!(false), &json!(null))
    );

    // A view has no rows of its own to invent.
    let refused = ipc
        .call(
            "generator_plan",
            json!({ "connectionId": id, "schema": "public", "table": "user_order_totals" }),
        )
        .unwrap_err();
    assert_eq!(refused["code"], "VALIDATION");
}

#[test]
fn generated_rows_are_written_through_ipc_as_the_dialog_sends_them() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let table = format!("angkordb_gen_ipc_{}", std::process::id());
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:gen", "sql": sql }),
        )
        .unwrap()
    };
    // Shaped like the seed's order_items, with a real foreign key to the seed's orders.
    run(&format!(
        "DROP TABLE IF EXISTS public.{table};
         CREATE TABLE public.{table} (
           order_id bigint NOT NULL REFERENCES public.orders (id),
           line_no smallint NOT NULL,
           product_sku text NOT NULL,
           qty integer NOT NULL CHECK (qty > 0),
           unit_price numeric(12, 2) NOT NULL,
           PRIMARY KEY (order_id, line_no)
         )"
    ));
    let count = || {
        ipc.call(
            "count_rows",
            json!({ "connectionId": id, "schema": "public", "table": table,
                    "filters": [], "rawWhere": null, "exact": true }),
        )
        .unwrap()["count"]
            .as_f64()
            .unwrap()
    };
    let wait = |job: &str| -> Value {
        for _ in 0..800 {
            let status = ipc.call("generate_status", json!({ "id": job })).unwrap();
            if status["state"] != "running" {
                return status;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("the write never finished");
    };

    // The JSON the dialog sends: names, then one array of text-or-null per row.
    let rows: Vec<Value> = (0..10_000)
        .map(|i| {
            json!([
                (i % 1000 + 1).to_string(),
                (i / 1000 + 1).to_string(),
                format!("sku-{i}"),
                (1 + i % 9).to_string(),
                "12.50"
            ])
        })
        .collect();
    let request = json!({ "schema": "public", "table": table,
        "columns": ["order_id", "line_no", "product_sku", "qty", "unit_price"], "rows": rows });
    let job = ipc
        .call(
            "start_generate",
            json!({ "connectionId": id, "request": request }),
        )
        .unwrap();
    let status = wait(job.as_str().unwrap());
    assert_eq!(status["state"], "done", "{status}");
    assert_eq!(status["rowsTotal"], json!(10_000));
    assert_eq!(status["rowsWritten"], json!(10_000));
    assert_eq!(status["table"], format!("public.{table}"));
    assert_eq!(status["error"], json!(null));
    assert_eq!(count(), 10_000.0);

    // The same keys again: refused, and the 10,000 stay as they were.
    let again = ipc
        .call(
            "start_generate",
            json!({ "connectionId": id, "request": request }),
        )
        .unwrap();
    let failed = wait(again.as_str().unwrap());
    assert_eq!(failed["state"], "failed", "{failed}");
    assert_eq!(failed["rowsWritten"], json!(0));
    assert!(
        failed["error"]["message"]
            .as_str()
            .unwrap()
            .contains("duplicate key"),
        "{failed}"
    );
    assert_eq!(count(), 10_000.0);

    assert_eq!(
        ipc.call("cancel_generate", json!({ "id": "nope" }))
            .unwrap(),
        json!(false)
    );
    assert_eq!(
        ipc.call("generate_status", json!({ "id": "nope" }))
            .unwrap_err()["code"],
        "NOT_FOUND"
    );
    run(&format!("DROP TABLE public.{table}"));

    // A read-only connection can't write.
    let read_only = dev_connection(&ipc, "read-only");
    let refused = ipc
        .call(
            "start_generate",
            json!({ "connectionId": read_only, "request": request }),
        )
        .unwrap_err();
    assert_eq!(refused["code"], "VALIDATION");
    assert!(refused["message"].as_str().unwrap().contains("read-only"));
}

#[test]
fn diagram_changes_are_applied_all_or_nothing_through_ipc() {
    if !dev_db_available() {
        return;
    }
    let ipc = setup();
    let id = dev_connection(&ipc, "off");
    let run = |sql: &str| {
        ipc.call(
            "run_query",
            json!({ "connectionId": id, "tabId": "query:1", "sql": sql }),
        )
        .unwrap()
    };
    let (parent, child) = ("ang112_ipc_parent", "ang112_ipc_child");
    run(&format!(
        "DROP TABLE IF EXISTS public.{child}; DROP TABLE IF EXISTS public.{parent}"
    ));

    let statements = json!([
        format!(
            "CREATE TABLE \"public\".\"{parent}\" (\"id\" bigint NOT NULL, PRIMARY KEY (\"id\"))"
        ),
        format!(
            "CREATE TABLE \"public\".\"{child}\" (\"id\" bigint NOT NULL, \"p\" bigint, PRIMARY KEY (\"id\"))"
        ),
        format!(
            "ALTER TABLE \"public\".\"{child}\" ADD CONSTRAINT \"{child}_p_fkey\" FOREIGN KEY (\"p\") REFERENCES \"public\".\"{parent}\" (\"id\")"
        ),
    ]);

    // A wrong last statement: the answer names it (from 0) and nothing is left behind.
    let mut bad = statements.as_array().unwrap().clone();
    bad.push(json!(
        "ALTER TABLE \"public\".\"ang112_ipc_missing\" ADD COLUMN \"x\" int"
    ));
    let failed = ipc
        .call(
            "apply_diagram_changes",
            json!({ "connectionId": id, "statements": bad }),
        )
        .unwrap();
    assert_eq!(failed["statements"], 0);
    assert_eq!(failed["failed"]["index"], 3);
    assert!(
        failed["failed"]["error"]["message"]
            .as_str()
            .unwrap()
            .contains("ang112_ipc_missing"),
        "{failed}"
    );
    let diagram = ipc
        .call(
            "schema_diagram",
            json!({ "connectionId": id, "schema": "public" }),
        )
        .unwrap();
    assert!(
        diagram["tables"]
            .as_array()
            .unwrap()
            .iter()
            .all(|t| t["name"] != parent && t["name"] != child),
        "rolled back"
    );

    let applied = ipc
        .call(
            "apply_diagram_changes",
            json!({ "connectionId": id, "statements": statements }),
        )
        .unwrap();
    assert_eq!(applied["statements"], 3);
    assert_eq!(applied["failed"], Value::Null);
    let diagram = ipc
        .call(
            "schema_diagram",
            json!({ "connectionId": id, "schema": "public" }),
        )
        .unwrap();
    assert!(
        diagram["foreignKeys"]
            .as_array()
            .unwrap()
            .iter()
            .any(|k| k["table"] == child && k["targetTable"] == parent),
        "{diagram}"
    );
    run(&format!(
        "DROP TABLE public.{child}; DROP TABLE public.{parent}"
    ));
}
