//! The operation Git stopped in the middle of, if there is one.

use serde::{Deserialize, Serialize};

use crate::system::{GitCommand, System};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Stopped {
    Rebase,
    CherryPick,
    Revert,
    Merge,
}

/// The operation, and the folder in which a rebase keeps its state.
pub struct Found {
    pub operation: Stopped,
    pub rebase_folder: Option<String>,
}

/// Fails when Git cannot read the repository.
pub async fn find_stopped(system: &System) -> Result<Option<Found>, String> {
    // Git says where the files are: a linked worktree or a submodule keeps
    // them outside `<repo>/.git`.
    let names = ["rebase-merge", "rebase-apply", "rebase-apply/applying", "CHERRY_PICK_HEAD", "REVERT_HEAD", "MERGE_HEAD"];
    let args: Vec<&str> = ["rev-parse"].into_iter().chain(names.iter().flat_map(|name| ["--git-path", name])).collect();
    let paths = system.git(GitCommand::read(&args)).await.text()?;
    let paths: Vec<String> = paths.lines().map(str::to_string).collect();
    let exist = system.files_exist(paths.clone()).await;
    let &[merge_rebase, apply_rebase, patches, cherry_pick, revert, merge] = exist.as_slice() else {
        return Err("Git did not say where it keeps its state.".into());
    };

    // A rebase comes first: one stopped on a conflict can leave the marker of
    // another operation behind, whose Continue and Abort would be wrong.
    // `git am` uses the folder of a rebase too, but no rebase command ends it.
    let rebase = if merge_rebase {
        Some(&paths[0])
    } else {
        Some(&paths[1]).filter(|_| apply_rebase && !patches)
    };
    let operation = match (rebase, cherry_pick, revert, merge) {
        (Some(_), ..) => Stopped::Rebase,
        (_, true, ..) => Stopped::CherryPick,
        (_, _, true, _) => Stopped::Revert,
        (.., true) => Stopped::Merge,
        _ => return Ok(None),
    };
    Ok(Some(Found { operation, rebase_folder: rebase.cloned() }))
}
