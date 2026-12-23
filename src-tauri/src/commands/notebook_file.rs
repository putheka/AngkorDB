//! Read and write the file of a SQL notebook the person picked (ANG-117).
//!
//! The page builds and checks the notebook; these commands only move its text to and from disk,
//! and only for `.angkordb-notebook` files that are notebooks: the page can't use them to read
//! or write anything else anywhere.

use std::fs;
use std::path::Path;

use crate::error::{AppError, AppResult};

/// The extension of a notebook file, without the dot.
const EXTENSION: &str = "angkordb-notebook";
/// What the `format` field of a notebook says.
const FORMAT: &str = "angkordb-notebook";
/// A notebook with results is a few hundred kilobytes; this is far past any real one.
const MAX_BYTES: u64 = 64 * 1024 * 1024;

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

fn checked_path(path: &str) -> AppResult<&Path> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(invalid("Choose a notebook file."));
    }
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(EXTENSION))
    {
        return Err(invalid(format!("A notebook file ends in .{EXTENSION}.")));
    }
    Ok(path)
}

/// The text of a notebook file. Whether it is a good notebook is for the page to say, so that a
/// damaged file can be explained rather than refused.
#[tauri::command]
#[specta::specta]
pub async fn read_notebook_file(path: String) -> AppResult<String> {
    let path = checked_path(&path)?;
    let meta = fs::metadata(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => AppError::NotFound(format!(
            "The notebook {} is not there any more.",
            path.display()
        )),
        _ => invalid(format!("Can't open {}: {e}.", path.display())),
    })?;
    if !meta.is_file() {
        return Err(invalid(format!("{} is not a file.", path.display())));
    }
    if meta.len() > MAX_BYTES {
        return Err(invalid("The notebook is too large to open."));
    }
    fs::read_to_string(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidData {
            invalid("The file is not text, so it is not a notebook.")
        } else {
            invalid(format!("Can't read {}: {e}.", path.display()))
        }
    })
}

/// Write a notebook to the file the person chose. Only JSON that says it is a notebook is
/// written. It goes to a new file first, so a notebook that was there is never half-replaced.
#[tauri::command]
#[specta::specta]
pub async fn write_notebook_file(path: String, contents: String) -> AppResult<()> {
    let path = checked_path(&path)?;
    if !path.parent().is_some_and(Path::is_dir) {
        return Err(invalid(format!(
            "The folder of {} does not exist.",
            path.display()
        )));
    }
    if contents.len() as u64 > MAX_BYTES {
        return Err(invalid("The notebook is too large to save."));
    }
    let is_notebook = serde_json::from_str::<serde_json::Value>(&contents)
        .ok()
        .and_then(|v| {
            v.get("format")
                .and_then(|f| f.as_str())
                .map(|f| f == FORMAT)
        })
        .unwrap_or(false);
    if !is_notebook {
        return Err(invalid("That is not a notebook."));
    }
    crate::fs_write::write_replacing(path, contents.as_bytes())
        .map_err(|e| invalid(format!("Can't write {}: {e}.", path.display())))
}

/// Write the Markdown document of a notebook to the file the person chose (ANG-120). Only a
/// `.md` or `.markdown` file in a folder that exists; written whole, as notebooks are.
#[tauri::command]
#[specta::specta]
pub async fn save_notebook_markdown(path: String, contents: String) -> AppResult<()> {
    let path = Path::new(&path);
    if !path.is_absolute() {
        return Err(invalid("Choose a file to save to."));
    }
    if !path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
    {
        return Err(invalid("A Markdown file ends in .md."));
    }
    if !path.parent().is_some_and(Path::is_dir) {
        return Err(invalid(format!(
            "The folder of {} does not exist.",
            path.display()
        )));
    }
    if contents.len() as u64 > MAX_BYTES {
        return Err(invalid("The document is too large to save."));
    }
    crate::fs_write::write_replacing(path, contents.as_bytes())
        .map_err(|e| invalid(format!("Can't write {}: {e}.", path.display())))
}
