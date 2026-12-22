//! The merge, rebase, cherry-pick, or revert a repository is part-way through,
//! as the page's banner shows it.

use serde_json::{json, Value};

use crate::system::{GitCommand, System};

/// Longest subject shown before it is cut.
const MAX_SUBJECT: usize = 120;
/// Status codes that mean an unmerged path.
const CONFLICTS: [&str; 7] = ["DD", "AU", "UD", "UA", "DU", "AA", "UU"];
/// A rebase writes different files depending on how it was started. The first
/// one with a subject counts.
const MESSAGES: [&str; 3] = ["message", "final-commit", "msg-clean"];

pub async fn repo_in_progress(system: System) -> Value {
    json!({ "state": read_state(&system).await })
}

/// Nothing when no operation is in progress, or the repository cannot be read.
async fn read_state(system: &System) -> Option<Value> {
    // Git says where the files are: a linked worktree or a submodule keeps
    // them outside `<repo>/.git`.
    let names = ["rebase-merge", "rebase-apply", "rebase-apply/applying", "CHERRY_PICK_HEAD", "REVERT_HEAD", "MERGE_HEAD"];
    let args: Vec<&str> = ["rev-parse"].into_iter().chain(names.iter().flat_map(|name| ["--git-path", name])).collect();
    let paths = system.git(GitCommand::read(&args)).await.text().ok()?;
    let paths: Vec<String> = paths.lines().map(str::to_string).collect();
    let exist = system.files_exist(paths.clone()).await;
    let &[merge_rebase, apply_rebase, patches, cherry_pick, revert, merge] = exist.as_slice() else {
        return None;
    };

    // A rebase comes first: one stopped on a conflict can leave the marker of
    // another operation behind, whose Continue and Abort would be wrong.
    // `git am` uses the folder of a rebase too, but no rebase command ends it.
    let rebase = if merge_rebase {
        Some(&paths[0])
    } else {
        paths.get(1).filter(|_| apply_rebase && !patches)
    };
    let operation = match (rebase, cherry_pick, revert, merge) {
        (Some(_), ..) => "rebase",
        (_, true, ..) => "cherry-pick",
        (_, _, true, _) => "revert",
        (.., true) => "merge",
        _ => return None,
    };
    let status = system.git(GitCommand::read(&["status", "--porcelain", "--untracked-files=all"]));
    let mut state = json!({ "subject": null, "rebaseProgress": null, "rebaseContext": null });
    if let Some(folder) = rebase {
        state = read_rebase(system, folder).await;
    }
    state["type"] = json!(operation);
    state["workingTreeStatus"] = json!(status.await.text().ok().map(|status| count_status(&status)));
    Some(state)
}

async fn read_rebase(system: &System, folder: &str) -> Value {
    // An interactive rebase counts in `msgnum` and `end`, one that applies
    // patches in `next` and `last`.
    let names = ["msgnum", "next", "end", "last", "head-name", "onto_name", "onto"];
    let paths = names.iter().chain(&MESSAGES).map(|name| format!("{folder}/{name}")).collect();
    let texts = system.read_git_files(paths).await;
    let text = |index: usize| texts.get(index).and_then(Option::as_deref).map(str::trim).filter(|text| !text.is_empty());
    let count = |index| text(index).and_then(|text| text.parse::<u32>().ok());

    let progress = count(0).or(count(1)).zip(count(2).or(count(3)));
    let onto = match (text(5), text(6)) {
        (Some(name), _) => Some(short_branch(name)),
        (None, Some(hash)) => Some(name_commit(system, hash).await),
        (None, None) => None,
    };
    json!({
        "subject": texts.iter().skip(names.len()).flatten().find_map(|text| subject_line(text)),
        "rebaseProgress": progress.map(|(current, total)| json!({ "current": current, "total": total })),
        "rebaseContext": { "branch": text(4).map(short_branch), "onto": onto },
    })
}

/// A branch at this commit, or the start of its hash.
async fn name_commit(system: &System, hash: &str) -> String {
    let args = ["for-each-ref", "--format=%(refname:short)", "--points-at", hash, "refs/heads", "refs/remotes"];
    let names = system.git(GitCommand::read(&args)).await.text_or_empty();
    names.lines().next().map_or_else(|| hash.chars().take(8).collect(), str::to_string)
}

fn short_branch(reference: &str) -> String {
    reference.strip_prefix("refs/heads/").unwrap_or(reference).to_string()
}

fn subject_line(message: &str) -> Option<String> {
    let subject = message.lines().map(str::trim).find(|line| !line.is_empty() && !line.starts_with('#'))?;
    let cut: String = subject.chars().take(MAX_SUBJECT).collect();
    Some(if cut.len() < subject.len() { format!("{cut}...") } else { cut })
}

fn count_status(porcelain: &str) -> Value {
    let (mut changed, mut staged, mut conflicts, mut untracked) = (0, 0, 0, 0);
    for code in porcelain.lines().filter_map(|line| line.get(..2)) {
        if code == "??" {
            untracked += 1;
        } else if CONFLICTS.contains(&code) {
            conflicts += 1;
        } else {
            staged += u32::from(!code.starts_with(' '));
            changed += u32::from(!code.ends_with(' '));
        }
    }
    json!({ "changed": changed, "staged": staged, "conflicts": conflicts, "untracked": untracked })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;

    const PATHS: &str = "rev-parse --git-path rebase-merge --git-path rebase-apply --git-path rebase-apply/applying --git-path CHERRY_PICK_HEAD --git-path REVERT_HEAD --git-path MERGE_HEAD";
    const WHERE: &str = "/g/rebase-merge\n/g/rebase-apply\n/g/rebase-apply/applying\n/g/CHERRY_PICK_HEAD\n/g/REVERT_HEAD\n/g/MERGE_HEAD\n";

    fn state(files: &[(&str, &str)], git: &[(&str, &str)]) -> Value {
        let git = [&[(PATHS, WHERE)], git].concat();
        ask(json!({ "command": "repoInProgress" }), Default::default(), &git, files).0["state"].clone()
    }

    #[test]
    fn each_marker_names_its_operation() {
        assert_eq!(state(&[], &[]), Value::Null);
        for (file, operation) in [("MERGE_HEAD", "merge"), ("CHERRY_PICK_HEAD", "cherry-pick"), ("REVERT_HEAD", "revert")] {
            let state = state(&[(&format!("/g/{file}"), "")], &[]);
            assert_eq!((&state["type"], &state["workingTreeStatus"]), (&json!(operation), &Value::Null));
        }
        assert_eq!(state(&[("/g/MERGE_HEAD", ""), ("/g/rebase-merge/end", "1")], &[])["type"], "rebase");
        // `git am`, which neither Continue nor Abort of a rebase would end.
        assert_eq!(state(&[("/g/rebase-apply/applying", "")], &[]), Value::Null);
    }

    #[test]
    fn a_rebase_says_how_far_it_got_and_onto_what() {
        let interactive = [
            ("/g/rebase-merge/msgnum", "3\n"),
            ("/g/rebase-merge/end", "7\n"),
            ("/g/rebase-merge/head-name", "refs/heads/feature\n"),
            ("/g/rebase-merge/onto", "abc1234567\n"),
            ("/g/rebase-merge/final-commit", "# note\n\nAdd it\n"),
        ];
        let named = "for-each-ref --format=%(refname:short) --points-at abc1234567 refs/heads refs/remotes";
        let seen = state(&interactive, &[(named, "origin/main\nother\n")]);
        assert_eq!(seen["rebaseProgress"], json!({ "current": 3, "total": 7 }));
        assert_eq!(seen["rebaseContext"], json!({ "branch": "feature", "onto": "origin/main" }));
        assert_eq!(seen["subject"], "Add it");
        assert_eq!(state(&interactive, &[])["rebaseContext"]["onto"], "abc12345");

        let patches = [("/g/rebase-apply/next", "2"), ("/g/rebase-apply/last", "5"), ("/g/rebase-apply/onto_name", "refs/heads/main")];
        let seen = state(&patches, &[]);
        assert_eq!(seen["rebaseProgress"], json!({ "current": 2, "total": 5 }));
        assert_eq!(seen["rebaseContext"], json!({ "branch": null, "onto": "main" }));
        assert_eq!(state(&patches[..1], &[])["rebaseProgress"], Value::Null);
    }

    #[test]
    fn counts_each_side_of_the_index_and_cuts_a_long_subject() {
        let status = count_status("MM a\nM  b\n M c\nUU d\n?? e\n\nM\n");
        assert_eq!(status, json!({ "changed": 2, "staged": 2, "conflicts": 1, "untracked": 1 }));
        let every_conflict = count_status("DD a\nAU b\nUD c\nUA d\nDU e\nAA f\nUU g");
        assert_eq!(every_conflict, json!({ "changed": 0, "staged": 0, "conflicts": 7, "untracked": 0 }));
        assert_eq!(subject_line(&"é".repeat(200)).unwrap().chars().count(), 123);
        assert_eq!(subject_line("# only a note\n"), None);
    }
}
