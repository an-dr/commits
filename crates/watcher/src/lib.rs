use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bones_kernel::logging::Logger;
use bones_kernel::watch::Watcher as RecommendedWatcher;

/// How long the tree must be quiet before a burst is reported as one event.
/// One `git commit` writes the index, several refs, a reflog and its objects;
/// reporting each separately would refresh the graph a dozen times over.
const QUIET_PERIOD: Duration = Duration::from_millis(150);

/// Directory names whose churn never changes what the app displays. A build
/// writing thousands of files under `target/` must not reach the app at all,
/// which is the difference between an idle app and one refreshing continuously.
const IGNORED_DIRECTORIES: [&str; 5] = ["target", "node_modules", "dist", ".tools", ".venv"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WatchKind {
    Full,
    Lightweight,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WatchEvent {
    pub request_id: u32,
    pub kind: WatchKind,
    pub repository: String,
    pub path: String,
}

/// Whether a changed path is worth reporting.
///
/// `.git/objects` is excluded for the same reason as a build directory: writing
/// a commit's objects says nothing the refs it then updates will not say, and a
/// large fetch writes a great many of them.
pub fn is_interesting(path: &Path) -> bool {
    let mut components = path.components().map(|c| c.as_os_str().to_string_lossy());
    let mut previous_was_git_dir = false;
    for component in &mut components {
        if IGNORED_DIRECTORIES.contains(&component.as_ref()) {
            return false;
        }
        if previous_was_git_dir && (component == "objects" || component == "lfs") {
            return false;
        }
        previous_was_git_dir = component == ".git";
    }
    true
}

/// Whether a path inside a repository's metadata is a lock a running Git
/// command is holding rather than a change to the repository.
pub fn is_metadata_lock(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension == "lock")
}

/// Asynchronous repository file watcher with coalescing and metadata filtering.
#[derive(Clone)]
pub struct RepoWatcher {
    watchers: Arc<Mutex<HashMap<u32, RecommendedWatcher>>>,
    stopped: Arc<Mutex<HashSet<u32>>>,
    logger: Option<Logger>,
}

impl RepoWatcher {
    pub fn new() -> Self {
        Self {
            watchers: Arc::new(Mutex::new(HashMap::new())),
            stopped: Arc::new(Mutex::new(HashSet::new())),
            logger: None,
        }
    }

    pub fn with_logger(mut self, logger: Logger) -> Self {
        self.logger = Some(logger);
        self
    }

    /// Whether the watch is registered and live. Registration is asynchronous,
    /// so this is how a caller knows the tree is actually being watched.
    pub fn is_watching(&self, request_id: u32) -> bool {
        self.watchers.lock().unwrap().contains_key(&request_id)
    }

    /// Registers a recursive watch off the caller's thread.
    pub fn start(
        &self,
        request_id: u32,
        repository: String,
        on_event: Arc<dyn Fn(WatchEvent) + Send + Sync>,
    ) -> Result<(), String> {
        let watchers = Arc::clone(&self.watchers);
        let stopped = Arc::clone(&self.stopped);
        let logger = self.logger.clone();
        std::thread::Builder::new()
            .name("commits-watch-registration".to_string())
            .spawn(move || {
                match register(request_id, &repository, on_event, logger.as_ref()) {
                    Ok(watcher) => {
                        let removed = {
                            let mut stopped = stopped.lock().unwrap();
                            if stopped.remove(&request_id) {
                                Some(watcher)
                            } else {
                                watchers.lock().unwrap().insert(request_id, watcher)
                            }
                        };
                        drop(removed);
                    }
                    Err(reason) => {
                        stopped.lock().unwrap().remove(&request_id);
                        if let Some(logger) = &logger {
                            logger.error("watcher", &format!("watching failed: {reason}"));
                        }
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    /// Stops a live or still-registering watch.
    pub fn stop(&self, request_id: u32) {
        let mut stopped = self.stopped.lock().unwrap();
        let removed = self.watchers.lock().unwrap().remove(&request_id);
        if removed.is_none() {
            stopped.insert(request_id);
        }
        drop(stopped);
        drop(removed);
    }

    /// Stops all live watches.
    pub fn stop_all(&self) {
        let removed: Vec<_> = self.watchers.lock().unwrap().drain().collect();
        drop(removed);
    }
}

impl Default for RepoWatcher {
    fn default() -> Self {
        Self::new()
    }
}

fn comparable_path(path: &Path) -> PathBuf {
    let text = path.to_string_lossy();
    let text = if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else {
        text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned()
    };
    #[cfg(windows)]
    let text = text.to_lowercase();
    PathBuf::from(text)
}

fn register(
    request_id: u32,
    repository_text: &str,
    on_event: Arc<dyn Fn(WatchEvent) + Send + Sync>,
    logger: Option<&Logger>,
) -> Result<RecommendedWatcher, String> {
    let repository =
        std::fs::canonicalize(repository_text).map_err(|error| error.to_string())?;
    let metadata = resolve_metadata_paths(&repository)?;
    let repository_owned = repository_text.to_string();
    let metadata_for_events: Vec<_> = metadata.iter().map(|path| comparable_path(path)).collect();
    let mut watcher = RecommendedWatcher::new(QUIET_PERIOD, move |_, change| {
        let paths: Vec<_> = change
            .paths
            .iter()
            .filter(|path| is_interesting(path))
            .filter(|path| {
                let comparable = comparable_path(path);
                let is_metadata = metadata_for_events
                    .iter()
                    .any(|root| comparable.starts_with(root));
                !is_metadata
                    || (!is_metadata_lock(path)
                        && !(path.is_dir() && metadata_for_events.contains(&comparable)))
            })
            .collect();
        let Some(path) = paths.first() else {
            return;
        };
        let full = paths.iter().any(|path| {
            metadata_for_events
                .iter()
                .any(|root| comparable_path(path).starts_with(root))
        });
        on_event(WatchEvent {
            request_id,
            kind: if full {
                WatchKind::Full
            } else {
                WatchKind::Lightweight
            },
            repository: repository_owned.clone(),
            path: path.to_string_lossy().into_owned(),
        });
    })?;
    let started = std::time::Instant::now();
    watcher
        .watch(&repository, true)
        .map_err(|error| error.to_string())?;
    if let Some(logger) = logger {
        logger.info(
            "watcher",
            &format!(
                "watching {} took {}ms",
                repository.display(),
                started.elapsed().as_millis()
            ),
        );
    }
    for path in metadata {
        if !comparable_path(&path).starts_with(comparable_path(&repository)) {
            watcher
                .watch(&path, true)
                .map_err(|error| error.to_string())?;
        }
    }
    Ok(watcher)
}

pub fn resolve_metadata_paths(repository: &Path) -> Result<Vec<PathBuf>, String> {
    let dot_git = repository.join(".git");
    let git_dir = if dot_git.is_dir() {
        dot_git
    } else {
        let text = std::fs::read_to_string(&dot_git).map_err(|error| error.to_string())?;
        let value = text
            .strip_prefix("gitdir:")
            .map(str::trim)
            .ok_or("invalid .git file")?;
        let path = PathBuf::from(value);
        if path.is_absolute() {
            path
        } else {
            repository.join(path)
        }
    };
    let git_dir = std::fs::canonicalize(&git_dir).map_err(|error| error.to_string())?;
    let mut paths = vec![git_dir.clone()];
    if let Ok(value) = std::fs::read_to_string(git_dir.join("commondir")) {
        let path = PathBuf::from(value.trim());
        let common = if path.is_absolute() {
            path
        } else {
            git_dir.join(path)
        };
        paths.push(std::fs::canonicalize(common).map_err(|error| error.to_string())?);
    }
    Ok(paths)
}

#[cfg(test)]
mod tests;
