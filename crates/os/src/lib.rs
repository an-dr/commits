//! Repository-scoped OS operations: reading a text file confined to one
//! repository, scanning a folder for repositories, launching a configured
//! diff or merge tool, GitHub OAuth device flow, and the file-backed
//! `rendezvous` handshake for `GIT_ASKPASS` and `GIT_EDITOR`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub mod discover;
pub mod github_auth;
pub mod rendezvous;

/// Largest working-tree file the page is served. Beyond this the view would be
/// unusable anyway, and the text crosses the panel boundary as one string.
pub const MAX_FILE_READ_BYTES: u64 = 4 * 1024 * 1024;

/// One side of a diff a tool is about to be handed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolBlob {
    pub name: String,
    pub bytes: Vec<u8>,
}

/// A typed external tool launch request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolRun {
    pub program: String,
    pub args: Vec<String>,
    pub left: Option<ToolBlob>,
    pub right: Option<ToolBlob>,
}

/// A prompt file written by `commits-askpass` or `commits-editor`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingPrompt {
    pub id: String,
    pub kind: String,
    pub message: String,
}

/// Starts one configured external tool and returns without waiting for it.
pub fn run_tool(run: &ToolRun) -> Result<(), String> {
    if run.program.trim().is_empty() {
        return Err(String::from("a tool run names no program"));
    }
    let args = materialize_tool_args(run, &std::env::temp_dir())?;
    match bones_kernel::launch::launch(&bones_kernel::launch::Program {
        program: run.program.clone(),
        args,
        cwd: std::env::current_dir().map_err(|error| error.to_string())?,
        env: Vec::new(),
    })? {
        bones_kernel::launch::Launched::Started => Ok(()),
        bones_kernel::launch::Launched::NotFound { searched } => {
            Err(format!("could not find {searched}"))
        }
    }
}

/// Strips everything but the file name, so a crafted name cannot place the
/// temporary file outside the directory chosen for it.
fn temp_file_name(name: &str) -> String {
    let stripped = name
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim_matches(|character: char| character == '.' || character.is_whitespace());
    if stripped.is_empty() {
        String::from("file")
    } else {
        stripped.to_string()
    }
}

/// Writes the diff sides into `directory` and substitutes their paths for the
/// `{left}` and `{right}` placeholders, returning the arguments to run with.
pub fn materialize_tool_args(run: &ToolRun, directory: &Path) -> Result<Vec<String>, String> {
    let mut left_path = String::new();
    let mut right_path = String::new();
    if run.left.is_some() || run.right.is_some() {
        let unique = format!(
            "commits-diff-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_nanos())
                .unwrap_or_default()
        );
        for (blob, slot, side) in [
            (run.left.as_ref(), &mut left_path, "left"),
            (run.right.as_ref(), &mut right_path, "right"),
        ] {
            let Some(blob) = blob else { continue };
            let folder = directory.join(&unique).join(side);
            std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
            let path = folder.join(temp_file_name(&blob.name));
            std::fs::write(&path, &blob.bytes).map_err(|error| error.to_string())?;
            *slot = path.to_string_lossy().into_owned();
        }
    }
    Ok(run
        .args
        .iter()
        .map(|argument| {
            argument
                .replace("{left}", &left_path)
                .replace("{right}", &right_path)
        })
        .collect())
}

/// Reads `path` only when it resolves inside `repository`. A byte that is not
/// UTF-8 becomes a replacement character.
pub fn read_repository_file(repository: &Path, path: &str) -> Result<Option<String>, String> {
    let root = repository
        .canonicalize()
        .map_err(|error| format!("repository is unavailable: {error}"))?;
    let Ok(target) = root.join(path).canonicalize() else {
        return Ok(None);
    };
    if !target.starts_with(&root) {
        return Err("a file read may not leave its repository".into());
    }
    let Ok(metadata) = std::fs::metadata(&target) else {
        return Ok(None);
    };
    if !metadata.is_file() || metadata.len() > MAX_FILE_READ_BYTES {
        return Ok(None);
    }
    Ok(std::fs::read(&target)
        .ok()
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned()))
}

/// Directory shared with `commits-askpass` and `commits-editor`.
pub fn prompt_directory() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(|parent| parent.join("saves/prompts")))
        .unwrap_or_else(|| PathBuf::from("saves/prompts"))
}

/// Polls `saves/prompts` for newly created helper prompt requests without
/// re-announcing prompts that are still waiting for an answer.
#[derive(Default)]
pub struct PromptPoller {
    announced: HashSet<String>,
}

impl PromptPoller {
    pub fn poll(&mut self) -> Vec<PendingPrompt> {
        let Ok(entries) = std::fs::read_dir(prompt_directory()) else {
            return Vec::new();
        };
        let mut waiting = HashSet::new();
        let mut newly_announced = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path
                .extension()
                .is_some_and(|extension| extension == "request")
            {
                continue;
            }
            let (Some(id), Ok(body)) = (
                path.file_stem().and_then(|value| value.to_str()),
                std::fs::read_to_string(&path),
            ) else {
                continue;
            };
            waiting.insert(id.to_string());
            if !self.announced.insert(id.to_string()) {
                continue;
            }
            let (kind, message) = body
                .split_once('\n')
                .map(|(k, m)| (k.to_string(), m.to_string()))
                .unwrap_or_else(|| (String::from("askpass"), body));
            newly_announced.push(PendingPrompt {
                id: id.to_string(),
                kind,
                message,
            });
        }
        self.announced.retain(|id| waiting.contains(id));
        newly_announced
    }

    pub fn reply(&self, id: &str, value: &str) -> Result<(), String> {
        rendezvous::reply(&prompt_directory(), id, value)
    }
}

#[cfg(test)]
mod rendezvous_tests;
#[cfg(test)]
mod tests;
