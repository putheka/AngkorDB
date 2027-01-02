use serde::Serialize;
use tauri::State;

use crate::menu::MenuUpdate;
use crate::state::AppState;
use crate::windows::Start;

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub name: String,
    /// From `tauri.conf.json`.
    pub version: String,
    /// The git commit the program was built from (`-dirty` when it had uncommitted changes).
    pub build: String,
}

/// What the person asks of every app in System Settings: three switches and the accent color.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DisplayOptions {
    pub reduce_motion: bool,
    pub reduce_transparency: bool,
    pub increase_contrast: bool,
    /// `#rrggbb`; nothing when the system has none.
    pub accent_color: Option<String>,
}

impl From<angkordb_macos_window::DisplayOptions> for DisplayOptions {
    fn from(o: angkordb_macos_window::DisplayOptions) -> Self {
        Self {
            reduce_motion: o.reduce_motion,
            reduce_transparency: o.reduce_transparency,
            increase_contrast: o.increase_contrast,
            accent_color: o.accent.map(|[r, g, b]| format!("#{r:02x}{g:02x}{b:02x}")),
        }
    }
}

/// Those settings as they are now. A change is sent as `display-options`.
#[tauri::command]
#[specta::specta]
pub fn display_options() -> DisplayOptions {
    angkordb_macos_window::display_options().into()
}

/// Smoke-test command: proves the React ⇄ Rust bridge works.
///
/// Reads compile-time constants rather than an `AppHandle`, so the command is not tied to
/// one Tauri runtime (tests call it through the mock runtime).
#[tauri::command]
#[specta::specta]
pub fn app_info() -> AppInfo {
    AppInfo {
        name: env!("CARGO_PKG_NAME").to_owned(),
        version: env!("ANGKORDB_VERSION").to_owned(),
        build: env!("ANGKORDB_BUILD").to_owned(),
    }
}

/// The page of a window says how many of its tabs have staged edits. While any window has some,
/// quitting asks first, closing that window asks, and the window shows the macOS "edited" dot.
/// With `running` jobs in the background both ask as well.
#[tauri::command]
#[specta::specta]
pub fn set_unsaved_changes(
    state: State<'_, AppState>,
    label: String,
    count: u32,
    running: Option<u32>,
) {
    state.set_unsaved_changes(&label, count, running.unwrap_or(0));
}

/// Does another window have unsaved edits or running jobs? Installing an update ends the app without
/// the question that quitting asks, so the page asks this first.
#[tauri::command]
#[specta::specta]
pub fn unsaved_elsewhere(state: State<'_, AppState>, label: String) -> bool {
    state.windows().unsaved_elsewhere(&label)
}

/// Go on quitting. Called by the page of a window once the person has decided about its unsaved
/// edits; other windows with edits are asked next, then the app exits.
#[tauri::command]
#[specta::specta]
pub fn quit_app(state: State<'_, AppState>, label: String) {
    state.quit(&label);
}

/// Close a window. Called by its page once the person has decided about its unsaved edits.
#[tauri::command]
#[specta::specta]
pub fn close_window(state: State<'_, AppState>, label: String) {
    state.close_window(&label);
}

/// Open another window (⇧⌘N): on the welcome screen, on the form for a new connection, or on
/// this connection. A connection that another window has open brings that window forward.
#[tauri::command]
#[specta::specta]
pub fn open_window(
    state: State<'_, AppState>,
    connection_id: Option<String>,
    new_connection: bool,
) {
    let start = match connection_id {
        Some(id) => Start::Connection(id),
        None if new_connection => Start::NewConnection,
        None => Start::Welcome,
    };
    state.open_window(start);
}

/// A window is about to open a connection (it can have several open). `false` when another window has it open (that window
/// is brought forward): a connection is open in one window at a time.
#[tauri::command]
#[specta::specta]
pub fn claim_connection(state: State<'_, AppState>, label: String, connection_id: String) -> bool {
    state.claim_connection(&label, &connection_id)
}

/// The window does not have this connection open any more (it was closed, or the connect failed).
#[tauri::command]
#[specta::specta]
pub fn release_connection(state: State<'_, AppState>, label: String, connection_id: String) {
    state.release_connection(&label, &connection_id);
}

/// Show the settings window (⌘,), opening it if it isn't open.
#[tauri::command]
#[specta::specta]
pub fn open_settings(state: State<'_, AppState>) {
    state.open_settings();
}

/// The page reports the "Confirm on quit" setting: with it on, quitting asks even when nothing
/// is unsaved.
#[tauri::command]
#[specta::specta]
pub fn set_confirm_on_quit(state: State<'_, AppState>, confirm: bool) {
    state.set_confirm_quit(confirm);
}

/// The page says which menu items have keys now and which can be chosen (ANG-55). Called when the
/// person changes a shortcut and when a screen opens or closes.
#[tauri::command]
#[specta::specta]
pub fn update_menu(state: State<'_, AppState>, label: String, updates: Vec<MenuUpdate>) {
    state.update_menu(&label, updates);
}

#[cfg(test)]
mod tests {
    #[test]
    fn the_build_names_a_commit() {
        let build = env!("ANGKORDB_BUILD");
        let commit = build.strip_suffix("-dirty").unwrap_or(build);
        assert!(
            commit == "unknown"
                || (commit.len() >= 7 && commit.chars().all(|c| c.is_ascii_hexdigit())),
            "{build}"
        );
    }
}
