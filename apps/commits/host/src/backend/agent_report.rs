//! Follows the files in which an AI agent reports its work in a repository.
//! The page reads what they say (`packages/core-protocol/src/agentReport.ts`).

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::thread;
use std::time::Duration;

use bones_kernel::ai::{remove_section, set_section, Lifetime, Section};
use serde_json::{json, Map, Value};

const FOLDER: &str = ".transparent-agent";
const AGENTS_FILE: &str = "AGENTS.md";
const INSTRUCTIONS_SECTION_ID: &str = "commits";
// Kept in sync with `COMMITS_INSTRUCTIONS` in `packages/core-protocol/src/agentReport.ts`.
const COMMITS_INSTRUCTIONS: &str = "## Commits\n\n- Report work of several steps with the `transparent-agent` skill (writes local progress to `.transparent-agent/`; never commit it).\n- Code reviews live in `.commits/reviews/` (with `.commits/AGENTS.md` describing the format and `.commits/exports/` for exported reports; never commit `.commits/`). Use the `commits-app` skill when asked to fix, answer, or write a review, or to open a branch or commit in Commits.";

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

/// Reads the report folder and whether `AGENTS.md` carries the Commits AI instructions.
pub fn read(root: &Path) -> Value {
    let folder = root.join(FOLDER);
    let instructions = inspect_instructions(root);
    match read_files(&folder) {
        Ok(files) => json!({ "files": files, "instructions": instructions }),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            json!({ "files": {}, "instructions": instructions })
        }
        Err(error) => json!({
            "files": {},
            "error": format!("{}: {error}", folder.display()),
            "instructions": instructions,
        }),
    }
}

/// Installs, updates, or removes the permanent Commits AI instructions section in `AGENTS.md`.
pub fn apply_instructions(root: &Path, action: &str) -> Result<(), String> {
    let path = root.join(AGENTS_FILE);
    match action {
        "install" | "update" => set_section(
            &path,
            &Section {
                id: INSTRUCTIONS_SECTION_ID.into(),
                lifetime: Lifetime::Permanent,
                text: COMMITS_INSTRUCTIONS.into(),
            },
        )
        .map(|_| ())
        .map_err(|error| error.to_string()),
        "delete" => remove_section(&path, INSTRUCTIONS_SECTION_ID)
            .map(|_| ())
            .map_err(|error| error.to_string()),
        other => Err(format!("unknown agent instructions action: {other}")),
    }
}

fn inspect_instructions(root: &Path) -> &'static str {
    let Ok(text) = std::fs::read_to_string(root.join(AGENTS_FILE)) else {
        return "missing";
    };
    let begin_prefix = format!("<!-- ai-section:begin id={INSTRUCTIONS_SECTION_ID} mode=");
    let end_line = format!("<!-- ai-section:end id={INSTRUCTIONS_SECTION_ID} -->");
    let normalized = text.replace("\r\n", "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut start: Option<(usize, &str)> = None;
    for (index, line) in lines.iter().enumerate() {
        let trimmed = line.trim_end();
        if start.is_none() {
            if let Some(rest) = trimmed.strip_prefix(&begin_prefix) {
                if let Some(mode) = rest.strip_suffix(" -->") {
                    start = Some((index, mode));
                }
            }
        } else if trimmed == end_line {
            let (begin_index, mode) = start.unwrap();
            let body = lines[begin_index + 1..index].join("\n");
            return if mode == "permanent" && body.trim() == COMMITS_INSTRUCTIONS {
                "current"
            } else {
                "outdated"
            };
        }
    }
    "missing"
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
        assert_eq!(read(root.path()), json!({ "files": {}, "instructions": "missing" }));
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
            }, "instructions": "missing" })
        );
    }

    #[test]
    fn installs_detects_outdated_and_deletes_instructions() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(inspect_instructions(root.path()), "missing");

        apply_instructions(root.path(), "install").unwrap();
        assert_eq!(inspect_instructions(root.path()), "current");

        let agents = root.path().join(AGENTS_FILE);
        std::fs::write(
            &agents,
            "<!-- ai-section:begin id=commits mode=permanent -->\nOld text.\n<!-- ai-section:end id=commits -->\n",
        )
        .unwrap();
        assert_eq!(inspect_instructions(root.path()), "outdated");

        apply_instructions(root.path(), "update").unwrap();
        assert_eq!(inspect_instructions(root.path()), "current");

        apply_instructions(root.path(), "delete").unwrap();
        assert_eq!(inspect_instructions(root.path()), "missing");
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
        assert_eq!(
            first,
            (root.path().to_path_buf(), json!({ "files": {}, "instructions": "missing" }))
        );

        let folder = root.path().join(FOLDER);
        std::fs::create_dir(&folder).unwrap();
        std::fs::write(folder.join("progress.json"), "{}").unwrap();
        let (_, report) = told.recv_timeout(wait).unwrap();
        assert_eq!(report["files"]["progress.json"], "{}");
        assert!(told.recv_timeout(INTERVAL * 2).is_err());
        drop(reports);
    }
}
