use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::launch_request::parse;

/// Resolved outcome of a CLI invocation or single-instance handoff.
#[derive(Debug, Clone, PartialEq)]
pub struct LaunchData {
    pub sequence: u32,
    pub outcome: LaunchOutcome,
    pub show: Option<String>,
    pub branch: Option<String>,
    pub commit: Option<String>,
    pub theme: Option<String>,
    pub theme_file_name: Option<String>,
    pub theme_file: Option<serde_json::Value>,
    pub theme_file_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaunchOutcome {
    None,
    Repositories(Vec<String>),
    Rejected(String),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SessionAppearancePayload<'a> {
    command: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme_file_name: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme_file: Option<&'a serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    theme_file_error: Option<&'a str>,
}

impl LaunchData {
    pub fn from_env() -> Self {
        Self::from_args(
            0,
            std::env::args().skip(1),
            std::env::current_dir().ok().as_deref(),
        )
    }

    pub fn from_args(
        sequence: u32,
        args: impl Iterator<Item = String>,
        working_dir: Option<&Path>,
    ) -> Self {
        let collected: Vec<String> = args.collect();
        let arguments = parse(&collected, working_dir);
        let outcome = arguments
            .path
            .as_deref()
            .map_or(LaunchOutcome::None, |path| check(path, working_dir));
        let theme_file = arguments.theme_file.as_deref().map(read_theme_file);
        Self {
            sequence,
            outcome,
            show: arguments.show,
            branch: arguments.branch,
            commit: arguments.commit,
            theme: arguments.theme,
            theme_file_name: arguments
                .theme_file
                .as_ref()
                .map(|path| path.to_string_lossy().into_owned()),
            theme_file: theme_file.as_ref().and_then(|read| read.as_ref().ok().cloned()),
            theme_file_error: theme_file
                .as_ref()
                .and_then(|read| read.as_ref().err().cloned()),
        }
    }

    pub fn has_session_appearance(&self) -> bool {
        self.theme.is_some()
            || self.theme_file_name.is_some()
            || self.theme_file.is_some()
            || self.theme_file_error.is_some()
    }

    pub fn session_appearance_message(&self) -> serde_json::Value {
        serde_json::to_value(SessionAppearancePayload {
            command: "standaloneSessionAppearance",
            theme: self.theme.as_deref(),
            theme_file_name: self.theme_file_name.as_deref(),
            theme_file: self.theme_file.as_ref(),
            theme_file_error: self.theme_file_error.as_deref(),
        })
        .unwrap_or_else(|_| serde_json::json!({ "command": "standaloneSessionAppearance" }))
    }
}

fn check(argument: &str, working_dir: Option<&Path>) -> LaunchOutcome {
    let trimmed = argument.trim();
    if trimmed.is_empty() {
        return LaunchOutcome::Rejected(String::from(
            "the repository path given on the command line is empty",
        ));
    }
    let requested = PathBuf::from(trimmed);
    let resolved = if requested.is_absolute() {
        requested
    } else {
        match working_dir {
            Some(dir) => dir.join(&requested),
            None => {
                return LaunchOutcome::Rejected(format!(
                    "could not resolve the relative path '{trimmed}': the working directory is unavailable"
                ))
            }
        }
    };
    let absolute = std::fs::canonicalize(&resolved).unwrap_or(resolved);
    let display = strip_verbatim(&absolute);
    if !absolute.exists() {
        return LaunchOutcome::Rejected(format!("there is nothing at {display}"));
    }
    if !absolute.is_dir() {
        return LaunchOutcome::Rejected(format!("{display} is a file, not a repository folder"));
    }
    let found = commits_os::discover::find_repositories(Path::new(&display));
    if found.is_empty() {
        return LaunchOutcome::Rejected(format!("there is no git repository in {display}"));
    }
    LaunchOutcome::Repositories(
        found
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect(),
    )
}

fn strip_verbatim(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    match text.strip_prefix(r"\\?\") {
        Some(stripped) => stripped.to_string(),
        None => text,
    }
}

fn read_theme_file(path: &Path) -> Result<serde_json::Value, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|error| error.to_string())?;
    let mut bytes = Vec::new();
    file.take(256 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > 256 * 1024 {
        return Err("exceeds 256 KiB".into());
    }
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{LaunchData, LaunchOutcome};

    #[test]
    fn resolves_repository_and_rejects_missing_path() {
        let temp = tempfile::tempdir().unwrap();
        let repo = temp.path().join("demo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();

        let ok = LaunchData::from_args(0, vec!["demo".into()].into_iter(), Some(temp.path()));
        assert!(matches!(ok.outcome, LaunchOutcome::Repositories(ref paths) if paths.len() == 1));

        let missing =
            LaunchData::from_args(1, vec!["missing".into()].into_iter(), Some(temp.path()));
        assert!(matches!(missing.outcome, LaunchOutcome::Rejected(_)));
    }
}
