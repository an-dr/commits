//! Follows the files in which an AI agent reports its work in a repository.
//! The page reads what they say (`packages/core-protocol/src/agentReport.ts`).

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::thread;
use std::time::Duration;

use serde_json::{json, Map, Value};

const FOLDER: &str = ".transparent-agent";

/// The files are few and small, so reading them costs less than watching a
/// folder that may not exist yet.
const INTERVAL: Duration = Duration::from_secs(1);

type Followed = Mutex<Option<PathBuf>>;

/// Reads one repository's report every second, until it is dropped.
pub struct AgentReports {
    repository: Arc<Followed>,
}

impl AgentReports {
    /// `changed` gets the repository and its report when the report is not
    /// the one it got last.
    pub fn new(changed: impl Fn(&Path, Value) + Send + 'static) -> Self {
        let repository = Arc::<Followed>::default();
        let followed = Arc::downgrade(&repository);
        thread::spawn(move || run(&followed, changed));
        Self { repository }
    }

    pub fn follow(&self, repository: &Path) {
        *self
            .repository
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = Some(repository.to_path_buf());
    }
}

fn run(followed: &Weak<Followed>, changed: impl Fn(&Path, Value)) {
    let mut last = None;
    while let Some(repository) = followed.upgrade() {
        let current = repository
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        drop(repository);
        if let Some(root) = current {
            let report = read(&root);
            let seen = Some((root, report));
            if seen != last {
                if let Some((root, report)) = &seen {
                    changed(root, report.clone());
                }
                last = seen;
            }
        }
        thread::sleep(INTERVAL);
    }
}

/// The report of a repository without one.
pub fn none() -> Value {
    json!({ "files": {} })
}

fn read(root: &Path) -> Value {
    let folder = root.join(FOLDER);
    match read_files(&folder) {
        Ok(files) => json!({ "files": files }),
        Err(error) if error.kind() == ErrorKind::NotFound => none(),
        Err(error) => json!({ "files": {}, "error": format!("{}: {error}", folder.display()) }),
    }
}

fn read_files(folder: &Path) -> std::io::Result<Map<String, Value>> {
    let mut files = Map::new();
    for entry in std::fs::read_dir(folder)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if !name.starts_with("progress.") || !name.ends_with(".json") {
            continue;
        }
        match std::fs::read(entry.path()) {
            Ok(bytes) => {
                files.insert(name, String::from_utf8_lossy(&bytes).into());
            }
            // Replaced or removed since it was listed: the next round sees it.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::channel;

    #[test]
    fn reads_the_progress_files_and_nothing_else() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(read(root.path()), none());
        let folder = root.path().join(FOLDER);
        std::fs::create_dir(&folder).unwrap();
        for name in ["progress.json", "progress.mine.json", "notes.json"] {
            std::fs::write(folder.join(name), name).unwrap();
        }
        assert_eq!(
            read(root.path()),
            json!({ "files": {
                "progress.json": "progress.json",
                "progress.mine.json": "progress.mine.json",
            } })
        );
    }

    #[test]
    fn tells_each_change_once() {
        let root = tempfile::tempdir().unwrap();
        let (sender, told) = channel();
        let reports = AgentReports::new(move |root, report| {
            let _ = sender.send((root.to_path_buf(), report));
        });
        reports.follow(root.path());
        let wait = Duration::from_secs(20);
        let first = told.recv_timeout(wait).unwrap();
        assert_eq!(first, (root.path().to_path_buf(), none()));

        let folder = root.path().join(FOLDER);
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("progress.json"), "{}").unwrap();
        let (_, report) = told.recv_timeout(wait).unwrap();
        assert_eq!(report["files"]["progress.json"], "{}");
        assert!(told.recv_timeout(INTERVAL * 2).is_err());
        drop(reports);
    }
}
