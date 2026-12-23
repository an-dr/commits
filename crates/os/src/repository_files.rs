//! File access for the shared core. Paths are relative to a repository, and one
//! that leads out of it, by `..` or through a link, is refused.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};

/// The text, with a replacement character for each byte that is not UTF-8, or
/// nothing when there is no such file or it is larger than `max_bytes`.
pub fn read(repository: &Path, path: &str, max_bytes: Option<u32>) -> Option<String> {
    let target = fs::canonicalize(repository.join(path)).ok()?;
    if !target.starts_with(fs::canonicalize(repository).ok()?) {
        return None;
    }
    let metadata = fs::metadata(&target).ok()?;
    if !metadata.is_file() || max_bytes.is_some_and(|max| metadata.len() > u64::from(max)) {
        return None;
    }
    Some(String::from_utf8_lossy(&fs::read(&target).ok()?).into_owned())
}

/// The names in a folder, none when there is no such folder.
pub fn list(repository: &Path, path: &str) -> Result<Vec<String>, String> {
    let folder = resolve(repository, path, 0)?;
    let entries = match fs::read_dir(folder) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries.map_err(failed("read", path))?,
    };
    // A name that is not Unicode cannot be asked for either.
    Ok(entries.flatten().filter_map(|entry| entry.file_name().into_string().ok()).collect())
}

/// Replaces the file in one step, so a crash never leaves half of it.
pub fn write(repository: &Path, path: &str, text: &str) -> Result<(), String> {
    let target = inside(repository, path)?;
    let mut temporary = target.clone().into_os_string();
    temporary.push(".tmp-write");
    let replace = || {
        create_folder_of(&target)?;
        let mut file = fs::File::create(&temporary)?;
        file.write_all(text.as_bytes())?;
        file.sync_all()?;
        drop(file);
        fs::rename(&temporary, &target)
    };
    replace().map_err(|error| {
        let _ = fs::remove_file(&temporary);
        failed("write", path)(error)
    })
}

/// Moves a file, but never over another one.
pub fn move_to(repository: &Path, from: &str, to: &str) -> Result<(), String> {
    let (source, target) = (inside(repository, from)?, inside(repository, to)?);
    if fs::symlink_metadata(&target).is_ok() {
        return Err(format!("Unable to move {from}: {to} is already there"));
    }
    create_folder_of(&target).and_then(|()| fs::rename(source, target)).map_err(failed("move", from))
}

/// Deletes a file or an empty folder. A link is deleted, not what it leads to.
pub fn delete(repository: &Path, path: &str) -> Result<(), String> {
    let target = inside(repository, path)?;
    let deleted = match fs::symlink_metadata(&target) {
        Ok(metadata) if metadata.is_dir() => fs::remove_dir(&target),
        Ok(_) => fs::remove_file(&target),
        Err(error) => Err(error),
    };
    match deleted {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        deleted => deleted.map_err(failed("delete", path)),
    }
}

fn create_folder_of(file: &Path) -> std::io::Result<()> {
    file.parent().map_or(Ok(()), fs::create_dir_all)
}

fn failed<'a>(what: &'a str, path: &'a str) -> impl Fn(std::io::Error) -> String + 'a {
    move |error| format!("Unable to {what} {path}: {error}")
}

/// Where `path` is, when the folder it is in is in the repository.
fn inside(repository: &Path, path: &str) -> Result<PathBuf, String> {
    resolve(repository, path, 1)
}

/// Where `path` is, when it leads to no place outside the repository. `above`
/// is 0 to check `path` itself, and 1 to check the folder it is in. This creates
/// nothing: when the checked folder does not exist yet, the nearest one above it
/// that does is checked, because the caller would create the rest inside that.
fn resolve(repository: &Path, path: &str, above: usize) -> Result<PathBuf, String> {
    let refused = || format!("{path} leads out of the repository");
    if !Path::new(path).components().all(|part| matches!(part, Component::Normal(_))) {
        return Err(refused());
    }
    let root = fs::canonicalize(repository).map_err(failed("open", &repository.to_string_lossy()))?;
    let target = repository.join(path);
    let folder = target.ancestors().skip(above).find_map(|folder| fs::canonicalize(folder).ok());
    if folder.is_some_and(|folder| folder.starts_with(root)) { Ok(target) } else { Err(refused()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A repository next to a file that is not in it.
    fn repository() -> (tempfile::TempDir, PathBuf) {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("repo");
        fs::create_dir(&root).unwrap();
        fs::write(folder.path().join("outside.txt"), "secret").unwrap();
        (folder, root)
    }

    #[test]
    fn reads_text_up_to_a_limit() {
        let (_folder, root) = repository();
        fs::create_dir(root.join("src")).unwrap();
        fs::write(root.join("src/latin.txt"), b"caf\xe9").unwrap();
        assert_eq!(read(&root, "src/latin.txt", Some(4)), Some("caf\u{fffd}".into()));
        assert_eq!(read(&root, "src/latin.txt", None), Some("caf\u{fffd}".into()));
        assert_eq!(read(&root, "src/latin.txt", Some(3)), None);
        assert_eq!(read(&root, "src/missing.txt", None), None);
        assert_eq!(read(&root, "src", None), None);
    }

    #[test]
    fn writes_moves_lists_and_deletes() {
        let (_folder, root) = repository();
        assert_eq!(list(&root, "a/b"), Ok(vec![]));
        write(&root, "a/b/one.txt", "1").unwrap();
        write(&root, "a/b/one.txt", "2").unwrap();
        assert_eq!(list(&root, "a/b"), Ok(vec!["one.txt".to_string()]));

        move_to(&root, "a/b/one.txt", "c/two.txt").unwrap();
        write(&root, "a/b/one.txt", "3").unwrap();
        assert!(move_to(&root, "a/b/one.txt", "c/two.txt").unwrap_err().contains("already there"));
        assert_eq!(read(&root, "c/two.txt", None), Some("2".into()));

        assert!(delete(&root, "a/b").is_err());
        for path in ["a/b/one.txt", "a/b", "a/b"] {
            assert_eq!(delete(&root, path), Ok(()));
        }
        assert_eq!(list(&root, "a"), Ok(vec![]));
    }

    #[test]
    fn a_failed_write_keeps_the_file_and_leaves_no_other() {
        let (_folder, root) = repository();
        fs::create_dir_all(root.join("a/taken")).unwrap();
        assert!(write(&root, "a/taken", "text").unwrap_err().contains("Unable to write a/taken"));
        assert_eq!(list(&root, "a"), Ok(vec!["taken".to_string()]));
    }

    #[test]
    fn refuses_every_path_that_leads_out() {
        let (folder, root) = repository();
        let absolute = folder.path().join("outside.txt").to_string_lossy().into_owned();
        let mut paths = vec!["../outside.txt".to_string(), absolute];
        #[cfg(unix)]
        std::os::unix::fs::symlink(folder.path(), root.join("link")).unwrap();
        #[cfg(windows)]
        let linked = std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .args([root.join("link"), folder.path().to_path_buf()])
            .output()
            .unwrap();
        #[cfg(windows)]
        assert!(linked.status.success());
        paths.push("link/outside.txt".into());

        fs::write(root.join("mine.txt"), "mine").unwrap();
        for path in &paths {
            assert_eq!(read(&root, path, None), None, "{path}");
            assert!(write(&root, path, "x").is_err(), "{path}");
            assert!(delete(&root, path).is_err(), "{path}");
            assert!(move_to(&root, path, "stolen.txt").is_err(), "{path}");
            assert!(move_to(&root, "mine.txt", &format!("{path}.new")).is_err(), "{path}");
        }
        assert!(list(&root, "link").is_err());
        assert!(list(&root, "..").is_err());
        assert_eq!(fs::read_to_string(folder.path().join("outside.txt")).unwrap(), "secret");
    }
}
