//! Replace a file the way a person expects: whole, or not at all.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Write `bytes` to `path` through a new file next to it, then rename that over `path`, so a
/// file that was there is never half-replaced.
///
/// The new file is created exclusively (`create_new`) under a name nobody can guess, so a
/// symlink or file somebody put there beforehand is never written through or reused; a link at
/// `path` itself is replaced, not followed. The new file is removed if anything fails.
pub fn write_replacing(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "the path has no folder"))?;
    let name = path
        .file_name()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "the path has no file name"))?
        .to_string_lossy();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    for attempt in 0..8u128 {
        let part = dir.join(format!(
            ".{name}.{}.{}.part",
            std::process::id(),
            nanos.wrapping_add(attempt)
        ));
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&part) {
            Ok(file) => file,
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        let written = file
            .write_all(bytes)
            .and_then(|()| file.sync_all())
            .and_then(|()| {
                drop(file);
                fs::rename(&part, path)
            });
        if written.is_err() {
            let _ = fs::remove_file(&part);
        }
        return written;
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "no free temporary file name",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_whole_and_leaves_nothing_behind() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.txt");
        write_replacing(&file, b"one").unwrap();
        write_replacing(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, ["a.txt"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_way_is_never_written_through() {
        use std::os::unix::fs::symlink;
        let dir = tempfile::tempdir().unwrap();
        let victim = dir.path().join("victim.txt");
        fs::write(&victim, b"precious").unwrap();
        // The names the old code would have used: a `.part` beside the file.
        let file = dir.path().join("a.txt");
        symlink(&victim, dir.path().join("a.part")).unwrap();
        symlink(&victim, dir.path().join("a.txt.part")).unwrap();
        // And a link where the file itself goes: it is replaced, not followed.
        symlink(&victim, &file).unwrap();
        write_replacing(&file, b"new").unwrap();
        assert_eq!(fs::read(&victim).unwrap(), b"precious");
        assert_eq!(fs::read(&file).unwrap(), b"new");
        assert!(
            !fs::symlink_metadata(&file)
                .unwrap()
                .file_type()
                .is_symlink()
        );
    }

    #[test]
    fn fails_cleanly_when_the_folder_is_missing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("nope").join("a.txt");
        assert!(write_replacing(&file, b"x").is_err());
    }
}
