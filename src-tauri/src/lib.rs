//! AngkorDB — native macOS PostgreSQL client.
//!
//! Module map:
//! - `commands` — `#[tauri::command]` handlers called from the React UI
//! - `db`       — Postgres layer: pools, per-tab clients, introspection, row fetching
//! - `models`   — serializable types shared with the frontend
//! - `state`    — global `AppState` managed by Tauri
//! - `error`    — `AppError`, serialized to `{ code, message, ... }` for the UI

pub mod auth;
pub mod commands;
pub mod db;
pub mod dock;
pub mod error;
pub mod exit;
pub mod fs_write;
pub mod menu;
pub mod models;
pub mod settings;
pub mod state;
pub mod storage;
pub mod windows;
pub mod words;

use std::path::Path;

use specta_typescript::Typescript;
use state::{AppState, WindowHooks};
use storage::history::HistoryStore;
use storage::workspace::WorkspaceStore;
use storage::{ConnectionManager, secrets::default_secret_store};
use tauri::Manager;
use tauri_specta::{Builder, collect_commands};
use windows::MAIN_LABEL;

/// Where the generated TypeScript bindings live, relative to `src-tauri/`.
pub const BINDINGS_PATH: &str = "../src/bindings.ts";

const BINDINGS_HEADER: &str =
    "// Regenerate with `npm run bindings` (also runs on every `npm run tauri dev`).";

/// Every command and shared type the UI can use. Add new commands here.
/// Generic over the runtime so tests can drive the same handlers through Tauri's mock runtime.
pub fn specta_builder<R: tauri::Runtime>() -> Builder<R> {
    Builder::<R>::new()
        // Our types have the same shape in both directions → one TS type each, no _Serialize split.
        .disable_serde_phases()
        .commands(collect_commands![
            commands::activity::list_activity,
            commands::activity::cancel_backend,
            commands::activity::terminate_backend,
            commands::app::app_info,
            commands::app::display_options,
            commands::app::set_unsaved_changes,
            commands::app::quit_app,
            commands::app::close_window,
            commands::app::open_window,
            commands::app::claim_connection,
            commands::app::release_connection,
            commands::app::open_settings,
            commands::app::update_menu,
            commands::app::set_confirm_on_quit,
            commands::connection_files::export_connections,
            commands::connection_files::read_connection_file,
            commands::connection_files::import_connections,
            commands::connections::list_connections,
            commands::connections::save_connection,
            commands::connections::delete_connection,
            commands::connections::duplicate_connection,
            commands::connections::test_connection,
            commands::connections::test_ssh,
            commands::connections::trust_ssh_host,
            commands::connections::resolve_ssh_alias,
            commands::connections::parse_connection_url,
            commands::connections::find_local_servers,
            commands::connections::connect_connection,
            commands::connections::connect_stage,
            commands::connections::cancel_connect,
            commands::connections::disconnect_connection,
            commands::connections::connection_health,
            commands::workspace::save_workspace,
            commands::workspace::load_workspace,
            commands::workspace::startup_state,
            commands::workspace::set_restore_on_launch,
            commands::workspace::set_last_connection,
            commands::schema::list_databases,
            commands::schema::database_tables,
            commands::schema::database_health,
            commands::schema::switch_database,
            commands::schema::list_schemas,
            commands::schema::list_objects,
            commands::schema::describe_table,
            commands::schema::list_enum_values,
            commands::schema::list_incoming_foreign_keys,
            commands::schema::completion_schema,
            commands::schema::schema_diagram,
            commands::schema::apply_diagram_changes,
            commands::schema::generator_plan,
            commands::diagram_file::save_diagram_image,
            commands::notebook_file::read_notebook_file,
            commands::notebook_file::write_notebook_file,
            commands::notebook_file::save_notebook_markdown,
            commands::schema::table_structure,
            commands::schema::table_health,
            commands::rows::fetch_rows,
            commands::rows::count_rows,
            commands::rows::linked_names,
            commands::rows::count_matching,
            commands::rows::column_statistics,
            commands::rows::summarize_column,
            commands::alter::preview_structure_changes,
            commands::alter::apply_structure_changes,
            commands::objects::preview_object_operation,
            commands::objects::apply_object_operation,
            commands::objects::object_definition,
            commands::objects::database_options,
            commands::objects::database_connections,
            commands::objects::sequence_info,
            commands::roles::list_roles,
            commands::roles::preview_role_operation,
            commands::roles::apply_role_operation,
            commands::privileges::object_privileges,
            commands::privileges::default_privileges,
            commands::privileges::preview_privilege_changes,
            commands::privileges::apply_privilege_changes,
            commands::changes::preview_changes,
            commands::changes::apply_changes,
            commands::changes::current_rows,
            commands::backup::detect_pg_tools,
            commands::backup::start_backup,
            commands::backup::start_restore,
            commands::backup::tool_status,
            commands::backup::cancel_tool,
            commands::generate::start_generate,
            commands::generate::generate_status,
            commands::generate::cancel_generate,
            commands::import::preview_import,
            commands::import::guess_import,
            commands::import::check_import,
            commands::import::start_import,
            commands::import::import_status,
            commands::import::cancel_import,
            commands::export::start_export,
            commands::export::export_status,
            commands::export::cancel_export,
            commands::value_search::start_value_search,
            commands::value_search::value_search_status,
            commands::value_search::cancel_value_search,
            commands::data_compare::start_data_compare,
            commands::data_compare::data_compare_status,
            commands::data_compare::cancel_data_compare,
            commands::data_compare::apply_data_sync,
            commands::data_compare::save_sync_script,
            commands::query::run_query,
            commands::query::explain_query,
            commands::query::query_fields,
            commands::query::cancel_query,
            commands::query::query_wait,
            commands::query::commit_query_tab,
            commands::query::rollback_query_tab,
            commands::query::query_tab_transaction,
            commands::query::close_query_tab,
            commands::query::statement_at,
            commands::query::split_sql,
            commands::history::list_history,
            commands::history::delete_history_entry,
            commands::history::clear_history,
            commands::history::list_saved_queries,
            commands::history::save_query,
            commands::history::delete_saved_query,
            commands::history::move_saved_query,
            commands::safety::classify_sql,
            commands::safety::estimate_writes,
            commands::safety::authenticate_user,
        ])
        .typ::<error::AppErrorPayload>()
        .typ::<models::connection::ConnectionConfig>()
}

/// Write `src/bindings.ts`. Runs on every debug start and from `npm run bindings`.
pub fn export_bindings(path: impl AsRef<Path>) -> Result<(), String> {
    specta_builder::<tauri::Wry>()
        .export(Typescript::default().header(BINDINGS_HEADER), path)
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(debug_assertions)]
    export_bindings(BINDINGS_PATH).expect("failed to export TypeScript bindings");

    let specta = specta_builder::<tauri::Wry>();
    let builder = tauri::Builder::default();
    // On Windows the menu would be a grey bar inside each window: the button in the title bar has
    // its items, and the page hears every key itself.
    #[cfg(not(windows))]
    let builder = builder
        .menu(menu::build)
        .on_menu_event(|app, event| menu::on_event(app, event.id().as_ref()));
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // Updates are downloaded from the GitHub release and checked against the public key in
        // tauri.conf.json (ANG-59); the process plugin restarts the app once one is installed.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Tells that a long query ended while another app was in front (ANG-206).
        .plugin(tauri_plugin_notification::init())
        // Size, position and maximized state of the window come back at the next launch (ANG-50).
        // Only the windows the app makes itself keep their place: the others open next to the one
        // they were made from.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(|label| label == MAIN_LABEL || label == settings::SETTINGS_LABEL)
                .build(),
        )
        .setup(|app| {
            let handle = app.handle().clone();
            angkordb_macos_window::on_display_options_change(move |options| {
                let options = commands::app::DisplayOptions::from(options);
                for label in handle.webview_windows().keys() {
                    windows::emit_to(&handle, label, windows::DISPLAY_OPTIONS, options.clone());
                }
            });
            // Settings live in ~/Library/Application Support/com.angkordb.app/.
            let dir = app.path().app_data_dir()?;
            let connections = ConnectionManager::new(&dir, default_secret_store()?);
            // History and saved queries: a file next to the connections. If it can't be opened
            // the app still works, with history that lasts until it quits.
            let history = std::fs::create_dir_all(&dir)
                .map_err(|e| error::AppError::Storage(e.to_string()))
                .and_then(|()| HistoryStore::open(&dir.join("history.sqlite")))
                .unwrap_or_else(|e| {
                    eprintln!("query history is not saved: {e}");
                    HistoryStore::in_memory().expect("an in-memory SQLite database")
                });
            // The workspace of each connection and what to do at launch (ANG-50): files in a
            // folder of their own; if it can't be made, they are kept until the app quits.
            let workspaces = WorkspaceStore::open(&dir.join("workspaces")).unwrap_or_else(|e| {
                eprintln!("workspaces are not saved: {}", e.message());
                WorkspaceStore::in_memory()
            });
            app.manage(
                AppState::new(connections)
                    .with_history(history)
                    .with_workspaces(workspaces),
            );

            // The sidebar of macOS apps lets the desktop show through (ANG-51); every window
            // that is made later gets the same.
            if let Some(main) = app.get_webview_window(MAIN_LABEL) {
                windows::style(&main);
            }
            app.state::<AppState>().windows().note_focus(MAIN_LABEL);

            // What commands may not do themselves: touch the windows and quit (ANG-29).
            let edited = app.handle().clone();
            let quitter = app.handle().clone();
            let asker = app.handle().clone();
            let closer = app.handle().clone();
            let maker = app.handle().clone();
            let focuser = app.handle().clone();
            let opener = app.handle().clone();
            let menu_owner = app.handle().clone();
            app.state::<AppState>().set_window_hooks(WindowHooks {
                set_edited: Box::new(move |label, is_edited| {
                    if let Some(window) = edited.get_webview_window(label) {
                        angkordb_macos_window::set_document_edited(&window, is_edited);
                    }
                }),
                quit: Box::new(move || quitter.exit(0)),
                ask_quit: Box::new(move |label| {
                    windows::focus(&asker, label);
                    windows::emit_to(&asker, label, windows::QUIT_REQUESTED, ());
                }),
                // Windows are closed on the main thread.
                close_window: Box::new(move |label| {
                    let app = closer.clone();
                    let label = label.to_owned();
                    let _ = closer.run_on_main_thread(move || {
                        if let Some(window) = app.get_webview_window(&label) {
                            let _ = window.destroy();
                        }
                    });
                }),
                open_window: Box::new(move |start| {
                    let app = maker.clone();
                    windows::where_windows_are_made(&maker, move || {
                        windows::open(&app, app.state::<AppState>().windows(), start);
                    });
                }),
                focus_window: Box::new(move |label| windows::focus(&focuser, label)),
                // The menu is changed on the main thread.
                update_menu: Box::new(move |updates| {
                    let app = menu_owner.clone();
                    let _ = menu_owner.run_on_main_thread(move || {
                        if let Some(menu) = app.menu() {
                            menu::apply_updates(&menu, &updates);
                        }
                    });
                }),
                open_settings: Box::new(move || {
                    let app = opener.clone();
                    windows::where_windows_are_made(&opener, move || settings::open(&app));
                }),
            });
            // The Dock icon's menu: recent connections (setup runs on the main thread).
            dock::install(app.handle());
            Ok(())
        })
        .invoke_handler(specta.invoke_handler())
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| exit::on_run_event(app, &event));
}
