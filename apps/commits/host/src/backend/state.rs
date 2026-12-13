//! Persistent standalone app state (recent repositories, last active repository).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

pub const MAX_RECENT_REPOSITORIES: usize = 10;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistentState {
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub last_active_repository: String,
    #[serde(default)]
    pub recent_repositories: Vec<String>,
    #[serde(default)]
    pub selected_commit: String,
    #[serde(default)]
    pub find: String,
    #[serde(default)]
    pub find_is_case_sensitive: bool,
    #[serde(default)]
    pub find_is_regex: bool,
}

fn default_version() -> u32 {
    1
}

impl Default for PersistentState {
    fn default() -> Self {
        Self {
            version: 1,
            last_active_repository: String::new(),
            recent_repositories: Vec::new(),
            selected_commit: String::new(),
            find: String::new(),
            find_is_case_sensitive: false,
            find_is_regex: false,
        }
    }
}

pub struct StateStore {
    path: PathBuf,
    state: PersistentState,
}

impl StateStore {
    pub fn open(state_dir: PathBuf) -> Self {
        let path = state_dir.join("commits-state.json");
        let state = load_state(&path).unwrap_or_default();
        Self { path, state }
    }

    pub fn state(&self) -> &PersistentState {
        &self.state
    }

    pub fn record_recent(&mut self, repository: &str) {
        let trimmed = repository.trim();
        if trimmed.is_empty() {
            return;
        }
        self.state.last_active_repository = trimmed.to_string();
        let key = normalize_key(trimmed);
        self.state
            .recent_repositories
            .retain(|existing| normalize_key(existing) != key);
        self.state.recent_repositories.insert(0, trimmed.to_string());
        self.state
            .recent_repositories
            .truncate(MAX_RECENT_REPOSITORIES);
        self.save();
    }

    fn save(&self) {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(bytes) = serde_json::to_vec_pretty(&self.state) {
            let _ = std::fs::write(&self.path, bytes);
        }
    }
}

fn load_state(path: &PathBuf) -> Option<PersistentState> {
    let bytes = std::fs::read(path).ok()?;
    let value: serde_json::Value = serde_json::from_slice(&bytes).ok()?;
    // Support both direct PersistentState and legacy `{ state: ... }` envelope.
    let target = value.get("state").unwrap_or(&value);
    serde_json::from_value(target.clone()).ok()
}

fn normalize_key(path: &str) -> String {
    path.replace('\\', "/").trim_end_matches('/').to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::{StateStore, MAX_RECENT_REPOSITORIES};

    #[test]
    fn records_deduplicates_and_persists_recent_repositories() {
        let dir = tempfile::tempdir().unwrap();
        let mut store = StateStore::open(dir.path().to_path_buf());
        for i in 0..12 {
            store.record_recent(&format!("/repo/{i}"));
        }
        assert_eq!(store.state().recent_repositories.len(), MAX_RECENT_REPOSITORIES);
        assert_eq!(store.state().last_active_repository, "/repo/11");

        store.record_recent("/repo/5/");
        assert_eq!(store.state().recent_repositories[0], "/repo/5/");
        assert_eq!(store.state().recent_repositories.len(), MAX_RECENT_REPOSITORIES);

        let reloaded = StateStore::open(dir.path().to_path_buf());
        assert_eq!(reloaded.state(), store.state());
    }
}
