//! Save the picture of an ER diagram the page drew (ANG-96).

use std::fs;
use std::path::Path;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::Deserialize;

use crate::error::{AppError, AppResult};

/// A diagram is a few hundred kilobytes; a few hundred tables at high resolution reach a few MB.
const MAX_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DiagramImageFormat {
    Png,
    Svg,
}

impl DiagramImageFormat {
    fn extension(self) -> &'static str {
        match self {
            Self::Png => "png",
            Self::Svg => "svg",
        }
    }
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::Validation(message.into())
}

/// The bytes of a diagram image, from what the page sent: base64 of the PNG, or the SVG text.
fn image_bytes(format: DiagramImageFormat, data: &str) -> AppResult<Vec<u8>> {
    let bytes = match format {
        DiagramImageFormat::Svg => data.as_bytes().to_vec(),
        DiagramImageFormat::Png => STANDARD
            .decode(data)
            .map_err(|_| invalid("The image is not valid."))?,
    };
    if bytes.is_empty() {
        return Err(invalid("The image is empty."));
    }
    if bytes.len() > MAX_BYTES {
        return Err(invalid("The image is too large to save."));
    }
    let looks_right = match format {
        DiagramImageFormat::Png => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        DiagramImageFormat::Svg => data.trim_start().starts_with("<svg") || data.contains("<svg"),
    };
    if !looks_right {
        return Err(invalid("The image is not a valid picture."));
    }
    Ok(bytes)
}

/// Write the picture of a diagram to the file the person chose. Only `.png` and `.svg` files are
/// written, and only what is a picture of that kind: the page can't use this to write anything
/// else anywhere.
#[tauri::command]
#[specta::specta]
pub async fn save_diagram_image(
    path: String,
    format: DiagramImageFormat,
    data: String,
) -> AppResult<()> {
    let path = Path::new(&path);
    if !path.is_absolute() {
        return Err(invalid("Choose where to save the file."));
    }
    let right_extension = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case(format.extension()));
    if !right_extension {
        return Err(invalid(format!(
            "The file must end in .{}.",
            format.extension()
        )));
    }
    if !path.parent().is_some_and(Path::is_dir) {
        return Err(invalid(format!(
            "The folder of {} does not exist.",
            path.display()
        )));
    }
    let bytes = image_bytes(format, &data)?;
    // Written next to its name first, so a file that was there is not half-replaced.
    let part = path.with_extension(format!("{}.part", format.extension()));
    fs::write(&part, bytes)
        .and_then(|()| fs::rename(&part, path))
        .map_err(|e| {
            let _ = fs::remove_file(&part);
            invalid(format!("Can't write {}: {e}.", path.display()))
        })
}
