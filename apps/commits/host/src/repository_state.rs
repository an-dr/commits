//! Native facts about a repository path that Git cannot report for a folder
//! that is missing or not a repository: whether it exists, whether it is a
//! repository, and which operation is in progress. See docs/repository-health.md.
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryState {
    pub exists: bool,
    pub is_repo: bool,
    pub operation: Option<String>,
}

/// Reads a repository's existence and in-progress operation from its Git
/// metadata, following a linked worktree's or submodule's `gitdir:` file.
pub fn repository_state(path: &Path) -> RepositoryState {
    let marker = path.join(".git");
    let metadata = if marker.is_dir() {
        Some(marker)
    } else {
        std::fs::read_to_string(&marker)
            .ok()
            .and_then(|text| {
                text.trim().strip_prefix("gitdir:").map(|value| {
                    let target = PathBuf::from(value.trim());
                    if target.is_absolute() {
                        target
                    } else {
                        path.join(target)
                    }
                })
            })
            .filter(|target| target.is_dir())
    };
    let operation = metadata.as_ref().and_then(|git| {
        [
            ("rebase-merge", "rebase"),
            ("rebase-apply", "rebase"),
            ("MERGE_HEAD", "merge"),
            ("CHERRY_PICK_HEAD", "cherry-pick"),
            ("REVERT_HEAD", "revert"),
            ("BISECT_LOG", "bisect"),
        ]
        .into_iter()
        .find(|(marker, _)| git.join(marker).exists())
        .map(|(_, operation)| operation.to_string())
    });
    RepositoryState {
        exists: path.is_dir(),
        is_repo: metadata.is_some(),
        operation,
    }
}

#[cfg(test)]
mod tests {
    use super::repository_state;

    #[test]
    fn detects_bisect_and_linked_worktree_operation_markers() {
        let directory = tempfile::tempdir().unwrap();
        let worktree = directory.path().join("worktree");
        let git = directory.path().join("metadata");
        std::fs::create_dir_all(&worktree).unwrap();
        std::fs::create_dir_all(&git).unwrap();
        std::fs::write(worktree.join(".git"), "gitdir: ../metadata").unwrap();
        std::fs::write(git.join("BISECT_LOG"), "bisect").unwrap();
        assert_eq!(
            repository_state(&worktree).operation.as_deref(),
            Some("bisect")
        );
        assert!(!repository_state(&directory.path().join("missing")).exists);
    }
}
