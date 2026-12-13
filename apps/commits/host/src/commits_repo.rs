use std::path::{Path, PathBuf};

/// Status of the fixed local clone of the commits project's own repository (`~/.commits/repo`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommitsRepoStatus {
    pub exists: bool,
    pub path: String,
    pub parent_path: String,
}

/// Resolves and checks `~/.commits/repo`, ensuring `~/.commits` exists so a
/// subsequent `git clone` has a working directory to spawn into.
pub struct CommitsRepoStore {
    path: Option<PathBuf>,
}

impl Default for CommitsRepoStore {
    fn default() -> Self {
        let path = dirs::home_dir().map(|home| home.join(".commits").join("repo"));
        if let Some(parent) = path.as_deref().and_then(Path::parent) {
            let _ = std::fs::create_dir_all(parent);
        }
        Self { path }
    }
}

impl CommitsRepoStore {
    #[cfg(test)]
    pub fn new(path: impl Into<PathBuf>) -> Self {
        let path = path.into();
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        Self { path: Some(path) }
    }

    pub fn status(&self) -> Result<CommitsRepoStatus, String> {
        let path = self
            .path
            .as_deref()
            .ok_or_else(|| String::from("could not resolve the user home directory"))?;
        let parent_path = path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        Ok(CommitsRepoStatus {
            exists: path.exists(),
            path: path.to_string_lossy().into_owned(),
            parent_path,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::CommitsRepoStore;

    #[test]
    fn reports_absent_then_present_and_creates_parent() {
        let temp = tempfile::tempdir().unwrap();
        let target = temp.path().join(".commits").join("repo");
        let store = CommitsRepoStore::new(&target);
        assert!(target.parent().unwrap().is_dir());
        let before = store.status().unwrap();
        assert!(!before.exists);
        assert_eq!(before.path, target.to_string_lossy());
        std::fs::create_dir_all(&target).unwrap();
        let after = store.status().unwrap();
        assert!(after.exists);
    }
}
