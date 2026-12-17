//! Review files under `.commits/reviews/` in a repository (ADR-021).
//!
//! The host stores and lists the files as opaque text; the page parses them.
//! Every write replaces the file atomically, so a crash never leaves half a
//! review behind. The folder carries a `.gitignore` of `*`, so reviews are
//! never committed.

use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

/// Everything Commits keeps in a repository, ignored by Git.
const FOLDER: &str = ".commits";
/// Where Commits up to 2.6 kept the same files.
const OLD_FOLDER: &str = ".tmp-code-review";
/// Folder of the review files, relative to the repository root.
const REVIEW_DIR: &str = ".commits/reviews";
/// Folder of exported Markdown, relative to the repository root.
const EXPORT_DIR: &str = ".commits/exports";
/// The agent to-do file, written at the repository root.
const AGENT_TODO_FILE: &str = "tmp-code-review-latest.md";
/// The page's guide for agents, kept next to the reviews it explains.
const AGENT_GUIDE_FILE: &str = "AGENTS.md";

/// Answers one `reviewStore` request for the repository at `repo`.
pub fn handle(repo: &str, message: &Value) -> Value {
    let request_id = message.get("requestId").cloned().unwrap_or(Value::Null);
    let op = message.get("op").and_then(Value::as_str).unwrap_or("");
    let root = Path::new(repo);
    move_old_folder(root);
    let result = match op {
        "list" => list(root).map(|files| json!({ "files": files })),
        "write" => match (id_of(message), message.get("content").and_then(Value::as_str)) {
            (Some(id), Some(content)) => write(root, &id, content).map(|_| json!({})),
            _ => Err("A review write needs an id and content.".to_string()),
        },
        "delete" => match id_of(message) {
            Some(id) => delete(root, &id).map(|_| json!({})),
            None => Err("A review delete needs an id.".to_string()),
        },
        "export" => match (
            message.get("fileName").and_then(Value::as_str),
            message.get("content").and_then(Value::as_str),
        ) {
            (Some(name), Some(content)) => {
                export(root, name, content).map(|path| json!({ "path": path }))
            }
            _ => Err("An export needs a file name and content.".to_string()),
        },
        _ => Err(format!("Unknown review store operation '{op}'.")),
    };
    let mut response = match result {
        Ok(body) => body,
        Err(error) => json!({ "error": error }),
    };
    response["command"] = json!("reviewStore");
    response["requestId"] = request_id;
    response["op"] = json!(op);
    if response.get("error").is_none() {
        response["error"] = Value::Null;
    }
    response
}

/// A review id is a file stem: letters, digits, `-` and `_` only, so it can
/// never name a path outside the folder.
fn id_of(message: &Value) -> Option<String> {
    let id = message.get("id").and_then(Value::as_str)?;
    is_safe_name(id).then(|| id.to_string())
}

fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn list(root: &Path) -> Result<Vec<Value>, String> {
    let dir = root.join(REVIEW_DIR);
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("Unable to read {}: {error}", dir.display())),
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if path.extension().and_then(|e| e.to_str()) != Some("json") || !is_safe_name(stem) {
            continue;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            files.push(json!({ "id": stem, "content": content }));
        }
    }
    files.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    Ok(files)
}

fn write(root: &Path, id: &str, content: &str) -> Result<(), String> {
    let dir = ensure_dir(root, REVIEW_DIR)?;
    atomic_write(&dir.join(format!("{id}.json")), content)
}

fn delete(root: &Path, id: &str) -> Result<(), String> {
    let path = root.join(REVIEW_DIR).join(format!("{id}.json"));
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("Unable to delete {}: {error}", path.display())),
    }
}

/// Writes an export. The agent to-do goes to the repository root, where
/// agents look for it; the agent guide goes into the review folder; any other
/// name goes to the exports folder.
fn export(root: &Path, name: &str, content: &str) -> Result<String, String> {
    let path = if name == AGENT_TODO_FILE {
        root.join(AGENT_TODO_FILE)
    } else if name == AGENT_GUIDE_FILE {
        ensure_dir(root, FOLDER)?.join(AGENT_GUIDE_FILE)
    } else {
        let stem = name.strip_suffix(".md").unwrap_or(name);
        if !is_safe_name(stem) {
            return Err(format!("'{name}' is not a valid export file name."));
        }
        ensure_dir(root, EXPORT_DIR)?.join(format!("{stem}.md"))
    };
    atomic_write(&path, content)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Creates `relative` under `root`, with a `.gitignore` of `*` in
/// `.commits`, so nothing in it is ever committed.
fn ensure_dir(root: &Path, relative: &str) -> Result<PathBuf, String> {
    let dir = root.join(relative);
    fs::create_dir_all(&dir).map_err(|e| format!("Unable to create {}: {e}", dir.display()))?;
    let ignore = root.join(FOLDER).join(".gitignore");
    if !ignore.exists() {
        atomic_write(&ignore, "*\n")?;
    }
    Ok(dir)
}

/// Moves what an older Commits left, file by file. A file that is already in
/// the new place, or that cannot be moved, stays where it was: a review is
/// never overwritten or lost.
fn move_old_folder(root: &Path) {
    let old = root.join(OLD_FOLDER);
    if !old.is_dir() {
        return;
    }
    for relative in ["reviews", "exports"] {
        let Ok(entries) = fs::read_dir(old.join(relative)) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(dir) = ensure_dir(root, &format!("{FOLDER}/{relative}")) else {
                return;
            };
            let target = dir.join(entry.file_name());
            if !target.exists() {
                let _ = fs::rename(entry.path(), target);
            }
        }
        // Fails while something is left in it.
        let _ = fs::remove_dir(old.join(relative));
    }
    let guide = root.join(FOLDER).join(AGENT_GUIDE_FILE);
    if root.join(FOLDER).is_dir() && !guide.exists() {
        let _ = fs::rename(old.join(AGENT_GUIDE_FILE), guide);
    }
    let only_ours = fs::read_dir(&old).is_ok_and(|mut entries| {
        entries.all(|entry| {
            entry.is_ok_and(|e| e.file_name() == ".gitignore" || e.file_name() == AGENT_GUIDE_FILE)
        })
    });
    if only_ours {
        let _ = fs::remove_dir_all(&old);
    }
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    let temporary = path.with_extension("tmp-write");
    let result = (|| {
        let mut file = fs::File::create(&temporary)?;
        file.write_all(content.as_bytes())?;
        file.sync_all()?;
        fs::rename(&temporary, path)
    })();
    result.map_err(|e| {
        let _ = fs::remove_file(&temporary);
        format!("Unable to write {}: {e}", path.display())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_repo(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("commits-review-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn call(root: &Path, message: Value) -> Value {
        handle(root.to_str().unwrap(), &message)
    }

    #[test]
    fn writes_lists_and_deletes_reviews() {
        let root = temp_repo("roundtrip");
        assert_eq!(call(&root, json!({ "op": "list", "requestId": 1 }))["files"], json!([]));
        let written = call(&root, json!({ "op": "write", "id": "r-1", "content": "{}", "requestId": 2 }));
        assert_eq!(written["error"], Value::Null);
        assert_eq!(written["requestId"], json!(2));
        assert_eq!(fs::read_to_string(root.join(".commits/.gitignore")).unwrap(), "*\n");
        let listed = call(&root, json!({ "op": "list" }));
        assert_eq!(listed["files"], json!([{ "id": "r-1", "content": "{}" }]));
        call(&root, json!({ "op": "delete", "id": "r-1" }));
        assert_eq!(call(&root, json!({ "op": "list" }))["files"], json!([]));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn moves_the_reviews_of_an_older_version_without_overwriting() {
        let root = temp_repo("move");
        let old = root.join(OLD_FOLDER);
        fs::create_dir_all(old.join("reviews")).unwrap();
        fs::write(old.join(".gitignore"), "*\n").unwrap();
        fs::write(old.join(AGENT_GUIDE_FILE), "old guide").unwrap();
        fs::write(old.join("reviews/r-1.json"), "1").unwrap();
        let listed = call(&root, json!({ "op": "list" }));
        assert_eq!(listed["files"], json!([{ "id": "r-1", "content": "1" }]));
        assert!(!old.exists());
        assert_eq!(fs::read_to_string(root.join(".commits/AGENTS.md")).unwrap(), "old guide");
        assert_eq!(fs::read_to_string(root.join(".commits/.gitignore")).unwrap(), "*\n");

        fs::create_dir_all(old.join("reviews")).unwrap();
        fs::write(old.join("reviews/r-1.json"), "other").unwrap();
        let listed = call(&root, json!({ "op": "list" }));
        assert_eq!(listed["files"], json!([{ "id": "r-1", "content": "1" }]));
        assert_eq!(fs::read_to_string(old.join("reviews/r-1.json")).unwrap(), "other");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refuses_ids_and_names_that_leave_the_folder() {
        let root = temp_repo("unsafe");
        let response = call(&root, json!({ "op": "write", "id": "../x", "content": "{}" }));
        assert!(response["error"].is_string());
        let response = call(&root, json!({ "op": "export", "fileName": "../x.md", "content": "" }));
        assert!(response["error"].is_string());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_the_agent_guide_into_the_review_folder() {
        let root = temp_repo("guide");
        call(&root, json!({ "op": "export", "fileName": AGENT_GUIDE_FILE, "content": "guide" }));
        assert_eq!(fs::read_to_string(root.join(".commits/AGENTS.md")).unwrap(), "guide");
        assert_eq!(fs::read_to_string(root.join(".commits/.gitignore")).unwrap(), "*
");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn exports_the_agent_todo_at_the_root_and_markdown_under_exports() {
        let root = temp_repo("export");
        call(&root, json!({ "op": "export", "fileName": AGENT_TODO_FILE, "content": "todo" }));
        assert_eq!(fs::read_to_string(root.join(AGENT_TODO_FILE)).unwrap(), "todo");
        let response = call(&root, json!({ "op": "export", "fileName": "review-1.md", "content": "md" }));
        assert!(response["path"].as_str().unwrap().ends_with("review-1.md"));
        assert_eq!(fs::read_to_string(root.join(EXPORT_DIR).join("review-1.md")).unwrap(), "md");
        let _ = fs::remove_dir_all(&root);
    }
}
