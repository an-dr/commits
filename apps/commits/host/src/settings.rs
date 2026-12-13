use std::io::Write;
use std::path::{Path, PathBuf};

use tempfile::NamedTempFile;

/// Attempts at replacing the settings file, and the pause after the first
/// failure. The pause widens by a further step each time, so the five attempts
/// span roughly 200ms in total -- long enough to outlast a scanner reading the
/// file, short enough that a genuine permission error still surfaces promptly.
const REPLACE_ATTEMPTS: u32 = 5;
const REPLACE_BACKOFF: std::time::Duration = std::time::Duration::from_millis(20);

/// Owns raw atomic access to `~/.commits/settings.json`.
#[derive(Clone)]
pub struct SettingsStore {
    path: Option<PathBuf>,
}

/// Where the settings document lives: `~/.commits/settings.json`.
pub fn settings_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".commits").join("settings.json"))
}

impl Default for SettingsStore {
    fn default() -> Self {
        Self {
            path: settings_path(),
        }
    }
}

impl SettingsStore {
    #[cfg(test)]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self {
            path: Some(path.into()),
        }
    }

    pub fn load(&self) -> Result<Vec<u8>, String> {
        let path = self.resolve_path()?;
        match std::fs::read(path) {
            Ok(bytes) => Ok(bytes),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(error) => Err(format!("reading {}: {error}", path.display())),
        }
    }

    pub fn save(&self, bytes: &[u8]) -> Result<(), String> {
        let path = self.resolve_path()?;
        let directory = path
            .parent()
            .ok_or_else(|| String::from("settings path has no parent directory"))?;
        std::fs::create_dir_all(directory)
            .map_err(|error| format!("creating {}: {error}", directory.display()))?;

        let mut temporary = NamedTempFile::new_in(directory)
            .map_err(|error| format!("creating settings temporary file: {error}"))?;
        temporary
            .write_all(bytes)
            .and_then(|()| temporary.as_file().sync_all())
            .map_err(|error| format!("writing settings temporary file: {error}"))?;
        persist_retrying_transient_conflicts(temporary, path)
            .map_err(|error| format!("replacing {}: {error}", path.display()))?;
        sync_directory(directory);
        Ok(())
    }

    fn resolve_path(&self) -> Result<&Path, String> {
        self.path
            .as_deref()
            .ok_or_else(|| String::from("could not resolve the user home directory"))
    }
}

fn persist_retrying_transient_conflicts(
    temporary: NamedTempFile,
    path: &Path,
) -> Result<(), std::io::Error> {
    let mut temporary = temporary;
    let mut attempt = 1;
    loop {
        match temporary.persist(path) {
            Ok(_) => return Ok(()),
            Err(error) => {
                if attempt >= REPLACE_ATTEMPTS || !is_transient_conflict(&error.error) {
                    return Err(error.error);
                }
                temporary = error.file;
                std::thread::sleep(REPLACE_BACKOFF * attempt);
                attempt += 1;
            }
        }
    }
}

#[cfg(windows)]
fn is_transient_conflict(error: &std::io::Error) -> bool {
    const ERROR_SHARING_VIOLATION: i32 = 32;
    error.kind() == std::io::ErrorKind::PermissionDenied
        || error.raw_os_error() == Some(ERROR_SHARING_VIOLATION)
}

#[cfg(not(windows))]
fn is_transient_conflict(_error: &std::io::Error) -> bool {
    false
}

#[cfg(not(windows))]
fn sync_directory(directory: &Path) {
    let _ = std::fs::File::open(directory).and_then(|file| file.sync_all());
}

#[cfg(windows)]
fn sync_directory(_directory: &Path) {}

#[cfg(test)]
mod tests {
    use super::SettingsStore;

    #[test]
    fn loads_missing_settings_and_atomically_replaces_existing_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("nested/settings.json");
        let store = SettingsStore::new(&path);

        assert_eq!(store.load().unwrap(), Vec::<u8>::new());
        store.save(b"old").unwrap();
        assert_eq!(store.load().unwrap(), b"old");
        store.save(b"new").unwrap();
        assert_eq!(store.load().unwrap(), b"new");
    }
}
