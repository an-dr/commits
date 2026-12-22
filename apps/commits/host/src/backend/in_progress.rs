//! The merge, rebase, cherry-pick, or revert a repository is part-way through,
//! as the page's banner shows it.

use std::path::{Path, PathBuf};

use commits_git::{GitResult, GitRunner};
use serde::Serialize;

const TIMEOUT_MS: u32 = 15_000;
/// Longest subject shown before it is cut.
const MAX_SUBJECT: usize = 120;
/// Status codes that mean an unmerged path.
const CONFLICTS: [&str; 7] = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"];

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InProgressState {
    #[serde(rename = "type")]
    pub operation: &'static str,
    pub subject: Option<String>,
    pub rebase_progress: Option<RebaseProgress>,
    pub rebase_context: Option<RebaseContext>,
    pub working_tree_status: Option<WorkingTreeStatus>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RebaseProgress {
    pub current: u32,
    pub total: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RebaseContext {
    pub branch: Option<String>,
    pub onto: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct WorkingTreeStatus {
    pub changed: u32,
    pub staged: u32,
    pub conflicts: u32,
    pub untracked: u32,
}

/// `None` when no operation is in progress, or the repository cannot be read.
pub fn read_in_progress(runner: &GitRunner, repo: &str) -> Option<InProgressState> {
    let git = |args: &[&str]| run(runner, repo, args);
    // Git says where the files are: a linked worktree or a submodule keeps
    // them outside `<repo>/.git`.
    let paths = git(&[
        "rev-parse",
        "--git-path", "rebase-merge",
        "--git-path", "rebase-apply",
        "--git-path", "CHERRY_PICK_HEAD",
        "--git-path", "REVERT_HEAD",
        "--git-path", "MERGE_HEAD",
    ])?;
    let paths: Vec<PathBuf> = paths.lines().map(|line| Path::new(repo).join(line)).collect();
    let [rebase_merge, rebase_apply, cherry_pick, revert, merge] = paths.as_slice() else {
        return None;
    };

    // A rebase comes first: one stopped on a conflict can leave the marker of
    // another operation behind, whose Continue and Abort would be wrong.
    let rebase = [rebase_merge, rebase_apply].into_iter().find(|path| path.exists());
    let operation = if rebase.is_some() {
        "rebase"
    } else {
        [(cherry_pick, "cherry-pick"), (revert, "revert"), (merge, "merge")]
            .into_iter()
            .find(|(marker, _)| marker.exists())?
            .1
    };
    let status = git(&["status", "--porcelain", "--untracked-files=all"]);
    Some(InProgressState {
        operation,
        subject: rebase.and_then(|path| rebase_subject(path)),
        rebase_progress: rebase.and_then(|path| rebase_progress(path)),
        rebase_context: rebase.map(|path| rebase_context(path, &git)),
        working_tree_status: status.map(|status| count_status(&status)),
    })
}

fn run(runner: &GitRunner, repo: &str, args: &[&str]) -> Option<String> {
    let args = args.iter().map(|arg| (*arg).to_string()).collect();
    let env = vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())];
    let result: GitResult = runner.run_simple(repo, args, env, TIMEOUT_MS);
    result.is_ok().then(|| result.stdout_lossy())
}

fn read(directory: &Path, name: &str) -> Option<String> {
    std::fs::read_to_string(directory.join(name)).ok()
}

/// A rebase writes different message files depending on how it was started.
fn rebase_subject(rebase: &Path) -> Option<String> {
    ["message", "final-commit", "msg-clean"]
        .into_iter()
        .find_map(|name| subject_line(&read(rebase, name)?))
}

fn subject_line(content: &str) -> Option<String> {
    let subject = content
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))?;
    let cut: String = subject.chars().take(MAX_SUBJECT).collect();
    Some(if cut.len() < subject.len() { format!("{cut}...") } else { cut })
}

/// An interactive rebase counts in `msgnum` and `end`, one that applies
/// patches in `next` and `last`.
fn rebase_progress(rebase: &Path) -> Option<RebaseProgress> {
    let count = |name| read(rebase, name)?.trim().parse().ok();
    Some(RebaseProgress {
        current: count("msgnum").or_else(|| count("next"))?,
        total: count("end").or_else(|| count("last"))?,
    })
}

/// `onto` holds a hash, so a name is preferred: the one Git recorded, then a
/// branch at that commit.
fn rebase_context(rebase: &Path, git: &impl Fn(&[&str]) -> Option<String>) -> RebaseContext {
    let name = |file| read(rebase, file).and_then(|text| short_branch(&text));
    let onto = name("onto_name").or_else(|| {
        let hash = read(rebase, "onto")?.trim().to_string();
        if hash.is_empty() {
            return None;
        }
        let branches = git(&[
            "for-each-ref",
            "--format=%(refname:short)",
            "--points-at",
            &hash,
            "refs/heads",
            "refs/remotes",
        ]);
        let named = branches.and_then(|names| names.lines().next().map(str::to_string));
        Some(named.unwrap_or_else(|| hash.chars().take(8).collect()))
    });
    RebaseContext { branch: name("head-name"), onto }
}

fn short_branch(reference: &str) -> Option<String> {
    let name = reference.trim();
    let name = name.strip_prefix("refs/heads/").unwrap_or(name);
    (!name.is_empty()).then(|| name.to_string())
}

fn count_status(porcelain: &str) -> WorkingTreeStatus {
    let mut status = WorkingTreeStatus::default();
    for code in porcelain.lines().filter_map(|line| line.get(..2)) {
        if code == "??" {
            status.untracked += 1;
        } else if CONFLICTS.contains(&code) {
            status.conflicts += 1;
        } else {
            status.staged += u32::from(!code.starts_with(' '));
            status.changed += u32::from(!code.ends_with(' '));
        }
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Repo(tempfile::TempDir, GitRunner);

    impl Repo {
        /// `main` and `topic` both change `a.txt`, so joining them conflicts.
        fn with_conflicting_branches() -> Self {
            let repo = Self(tempfile::tempdir().unwrap(), GitRunner::new(2));
            repo.git(&["init", "-b", "main"]);
            for (key, value) in [("user.name", "T"), ("user.email", "t@example.com"), ("commit.gpgsign", "false")] {
                repo.git(&["config", key, value]);
            }
            repo.commit("base");
            repo.git(&["switch", "-c", "topic"]);
            repo.commit("topic");
            repo.git(&["switch", "main"]);
            repo.commit("main");
            repo
        }

        fn path(&self) -> String {
            self.0.path().to_string_lossy().into_owned()
        }

        fn git(&self, args: &[&str]) -> Option<String> {
            run(&self.1, &self.path(), args)
        }

        fn commit(&self, text: &str) {
            std::fs::write(self.0.path().join("a.txt"), text).unwrap();
            self.git(&["add", "."]).unwrap();
            self.git(&["commit", "-m", text]).unwrap();
        }

        fn state(&self) -> Option<InProgressState> {
            read_in_progress(&self.1, &self.path())
        }
    }

    #[test]
    fn reports_a_conflicting_merge_with_its_working_tree() {
        let repo = Repo::with_conflicting_branches();
        assert_eq!(repo.state(), None);
        assert!(repo.git(&["merge", "topic"]).is_none());
        std::fs::write(repo.0.path().join("new.txt"), "").unwrap();

        let state = serde_json::to_value(repo.state()).unwrap();
        assert_eq!(
            state,
            serde_json::json!({
                "type": "merge",
                "subject": null,
                "rebaseProgress": null,
                "rebaseContext": null,
                "workingTreeStatus": { "changed": 0, "staged": 0, "conflicts": 1, "untracked": 1 },
            })
        );
    }

    #[test]
    fn reports_how_far_a_rebase_got_and_onto_what() {
        let repo = Repo::with_conflicting_branches();
        repo.git(&["switch", "topic"]).unwrap();
        assert!(repo.git(&["rebase", "main"]).is_none());

        let state = repo.state().unwrap();
        assert_eq!(state.operation, "rebase");
        assert_eq!(state.subject.as_deref(), Some("topic"));
        assert_eq!(state.rebase_progress, Some(RebaseProgress { current: 1, total: 1 }));
        let context = RebaseContext { branch: Some("topic".into()), onto: Some("main".into()) };
        assert_eq!(state.rebase_context, Some(context));
    }

    #[test]
    fn tells_a_cherry_pick_from_a_revert_in_a_linked_worktree() {
        let repo = Repo::with_conflicting_branches();
        let parent = tempfile::tempdir().unwrap();
        let linked = parent.path().join("linked").to_string_lossy().into_owned();
        repo.git(&["worktree", "add", "--detach", &linked, "main"]).unwrap();

        run(&repo.1, &linked, &["cherry-pick", "topic"]);
        assert_eq!(read_in_progress(&repo.1, &linked).unwrap().operation, "cherry-pick");
        assert_eq!(repo.state(), None);

        run(&repo.1, &linked, &["cherry-pick", "--abort"]).unwrap();
        run(&repo.1, &linked, &["revert", "--no-edit", "main~1"]);
        assert_eq!(read_in_progress(&repo.1, &linked).unwrap().operation, "revert");
    }

    #[test]
    fn counts_each_side_of_the_index_and_cuts_a_long_subject() {
        let status = count_status("MM a\nM  b\n M c\nUU d\n?? e\n");
        assert_eq!(status, WorkingTreeStatus { changed: 2, staged: 2, conflicts: 1, untracked: 1 });
        assert_eq!(subject_line("# note\n\n  Real subject\n").as_deref(), Some("Real subject"));
        assert_eq!(subject_line(&"é".repeat(200)).unwrap().chars().count(), 123);
        assert_eq!(subject_line("# only a note\n"), None);
    }
}
