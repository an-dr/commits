//! All Git mutation actions routed from the shared webview protocol.

use commits_git::GitRunner;
use serde_json::{json, Value};

use commits_core::git_parsers::author_identity_args;
use commits_core::operation::Operation;

use super::core_host::run_operation;

const DEFAULT_TIMEOUT_MS: u32 = 30_000;
const LONG_TIMEOUT_MS: u32 = 120_000;
/// Outlasts `commits-askpass` (20 minutes) so interactive auth never times out prematurely.
const NETWORK_TIMEOUT_MS: u32 = 1_200_000;

/// Executes a Git mutation command on `repo` and returns the JSON response
/// message (`{ command, status, ... }`).
pub fn run_action(runner: &GitRunner, repo: &str, command: &str, message: &Value) -> Option<Value> {
    let run = |args: Vec<String>, timeout_ms: u32| -> Option<String> {
        if repo.is_empty() {
            return Some("No repository is open.".into());
        }
        let res = runner.run_simple(repo, args, Vec::new(), timeout_ms);
        if res.is_ok() {
            None
        } else {
            Some(res.error_message())
        }
    };

    let str_field = |key: &str| message.get(key).and_then(Value::as_str).unwrap_or("");
    let bool_field = |key: &str| message.get(key).and_then(Value::as_bool).unwrap_or(false);
    let str_array = |key: &str| -> Vec<String> {
        message
            .get(key)
            .and_then(Value::as_array)
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };

    let status = match command {
        "stageFiles" => {
            if repo.is_empty() {
                Some("No repository is open.".into())
            } else {
                let files = str_array("files");
                let status = run_operation(runner, repo, Operation::StageFiles { files });
                status.as_str().map(str::to_string)
            }
        }
        "unstageFiles" => {
            let files = str_array("files");
            if files.is_empty() {
                None
            } else {
                let mut args = vec!["reset".into(), "--quiet".into(), "HEAD".into(), "--".into()];
                args.extend(files);
                run(args, DEFAULT_TIMEOUT_MS)
            }
        }
        "discardFiles" => discard_files(
            runner,
            repo,
            str_array("files"),
            str_field("renamedFrom"),
            bool_field("untracked"),
        ),
        "cleanWorkingTree" => {
            let stash = bool_field("stash");
            let stash_message = str_field("stashMessage").trim().to_string();
            let revert_tracked = bool_field("revertTracked");
            let clean_untracked = bool_field("cleanUntracked");
            let reset_submodules = bool_field("resetSubmodules");

            let mut err: Option<String> = None;
            if stash {
                let mut args = vec!["stash".into(), "push".into()];
                if clean_untracked {
                    args.push("--include-untracked".into());
                }
                if !stash_message.is_empty() {
                    args.push("--message".into());
                    args.push(stash_message);
                }
                err = run(args, DEFAULT_TIMEOUT_MS);
            }
            if err.is_none() && revert_tracked {
                err = run(
                    vec!["reset".into(), "--hard".into(), "HEAD".into()],
                    DEFAULT_TIMEOUT_MS,
                );
            }
            if err.is_none() && clean_untracked {
                err = run(vec!["clean".into(), "-fd".into()], DEFAULT_TIMEOUT_MS);
            }
            if err.is_none() && reset_submodules {
                err = run(
                    vec![
                        "submodule".into(),
                        "update".into(),
                        "--init".into(),
                        "--recursive".into(),
                        "--force".into(),
                    ],
                    LONG_TIMEOUT_MS,
                );
            }
            err
        }
        "commitChanges" => {
            let mut args = vec!["commit".into()];
            if bool_field("amend") {
                args.push("--amend".into());
            }
            let author = str_field("author").trim();
            if !author.is_empty() {
                args.push("--author".into());
                args.push(author.into());
            }
            args.push("--message".into());
            args.push(str_field("message").into());
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "remoteOperation" => {
            let op = str_field("operation");
            let args = match op {
                "fetch" => vec!["fetch".into(), "--all".into()],
                "pull" => vec!["pull".into()],
                "push" => vec!["push".into()],
                _ => return Some(json!({ "command": "remoteOperation", "operation": op, "status": "Unknown remote operation." })),
            };
            let status = run(args, NETWORK_TIMEOUT_MS);
            return Some(json!({ "command": "remoteOperation", "operation": op, "status": status }));
        }
        "pullBranch" => {
            let remote = str_field("remote");
            let branch = str_field("branchName");
            run(vec!["pull".into(), remote.into(), branch.into()], NETWORK_TIMEOUT_MS)
        }
        "deleteRemoteBranch" => {
            let remote = str_field("remote");
            let branch = str_field("branchName");
            run(
                vec!["push".into(), remote.into(), "--delete".into(), branch.into()],
                NETWORK_TIMEOUT_MS,
            )
        }
        "checkoutBranch" => {
            let branch = str_field("branchName");
            let remote_branch = message.get("remoteBranch").and_then(Value::as_str);
            let args = match remote_branch {
                Some(rb) if !rb.is_empty() => {
                    vec!["checkout".into(), "-b".into(), branch.into(), rb.into()]
                }
                _ => vec!["checkout".into(), branch.into()],
            };
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "renameBranch" => run(
            vec![
                "branch".into(),
                "-m".into(),
                str_field("oldName").into(),
                str_field("newName").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "deleteBranch" => run(
            vec![
                "branch".into(),
                if bool_field("forceDelete") { "-D" } else { "-d" }.into(),
                str_field("branchName").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "pruneLocalBranches" => {
            let fetch_prune = bool_field("fetchPrune");
            let delete_gone = bool_field("deleteGone");
            let delete_merged = bool_field("deleteMerged");
            let force_gone = bool_field("forceDeleteGone");

            let mut err: Option<String> = None;
            if fetch_prune {
                err = run(
                    vec!["fetch".into(), "--all".into(), "--prune".into()],
                    NETWORK_TIMEOUT_MS,
                );
            }
            if err.is_none() && (delete_gone || delete_merged) {
                let current_res = runner.run_simple(
                    repo,
                    vec!["rev-parse".into(), "--abbrev-ref".into(), "HEAD".into()],
                    Vec::new(),
                    DEFAULT_TIMEOUT_MS,
                );
                let current_branch = String::from_utf8_lossy(&current_res.stdout)
                    .trim()
                    .to_string();
                let mut to_delete: Vec<(String, bool)> = Vec::new();

                if delete_gone {
                    let res = runner.run_simple(
                        repo,
                        vec![
                            "for-each-ref".into(),
                            "--format=%(refname:short)\t%(upstream:track)".into(),
                            "refs/heads".into(),
                        ],
                        Vec::new(),
                        DEFAULT_TIMEOUT_MS,
                    );
                    if !res.is_ok() {
                        err = Some(res.error_message());
                    } else {
                        let stdout = String::from_utf8_lossy(&res.stdout);
                        for line in stdout.lines() {
                            let mut parts = line.splitn(2, '\t');
                            let branch = parts.next().unwrap_or("").trim();
                            let track = parts.next().unwrap_or("").trim();
                            if !branch.is_empty()
                                && branch != current_branch
                                && track == "[gone]"
                            {
                                to_delete.push((branch.to_string(), force_gone));
                            }
                        }
                    }
                }

                if err.is_none() && delete_merged {
                    let res = runner.run_simple(
                        repo,
                        vec![
                            "branch".into(),
                            "--merged".into(),
                            "HEAD".into(),
                            "--format=%(refname:short)".into(),
                        ],
                        Vec::new(),
                        DEFAULT_TIMEOUT_MS,
                    );
                    if !res.is_ok() {
                        err = Some(res.error_message());
                    } else {
                        let stdout = String::from_utf8_lossy(&res.stdout);
                        for line in stdout.lines() {
                            let branch = line.trim();
                            if !branch.is_empty()
                                && branch != current_branch
                                && branch != "main"
                                && branch != "master"
                                && !to_delete.iter().any(|(b, _)| b == branch)
                            {
                                to_delete.push((branch.to_string(), false));
                            }
                        }
                    }
                }

                if err.is_none() {
                    let mut failures: Vec<String> = Vec::new();
                    for (branch, force) in to_delete {
                        let flag = if force { "-D" } else { "-d" };
                        if let Some(msg) = run(
                            vec!["branch".into(), flag.into(), branch.clone()],
                            DEFAULT_TIMEOUT_MS,
                        ) {
                            failures.push(format!("{branch}: {msg}"));
                        }
                    }
                    if !failures.is_empty() {
                        err = Some(failures.join("\n"));
                    }
                }
            }
            err
        }
        "mergeBranch" => {
            let mut args = vec!["merge".into(), str_field("branchName").into()];
            if bool_field("createNewCommit") {
                args.push("--no-ff".into());
            }
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "mergeCommit" => {
            let mut args = vec!["merge".into(), str_field("commitHash").into()];
            if bool_field("createNewCommit") {
                args.push("--no-ff".into());
            }
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "createBranch" => {
            let name = str_field("branchName");
            let hash = str_field("commitHash");
            let args = if bool_field("checkout") {
                vec!["checkout".into(), "-b".into(), name.into(), hash.into()]
            } else if bool_field("force") {
                vec!["branch".into(), "-f".into(), name.into(), hash.into()]
            } else {
                vec!["branch".into(), name.into(), hash.into()]
            };
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "rebase" => {
            let mut args = vec!["rebase".into(), str_field("commitHash").into()];
            if bool_field("ignoreDate") {
                args.push("--ignore-date".into());
            }
            run(args, LONG_TIMEOUT_MS)
        }
        "inProgressAction" => {
            let op = match str_field("operationType") {
                "rebase" => "rebase",
                "cherry-pick" => "cherry-pick",
                "revert" => "revert",
                _ => "merge",
            };
            let act = if str_field("action") == "abort" {
                "--abort"
            } else {
                "--continue"
            };
            run(vec![op.into(), act.into()], LONG_TIMEOUT_MS)
        }
        "checkoutCommit" => run(
            vec!["checkout".into(), str_field("commitHash").into()],
            DEFAULT_TIMEOUT_MS,
        ),
        "cherrypickCommit" => {
            let mut args = vec!["cherry-pick".into()];
            let parent = message
                .get("parentIndex")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            if parent > 0 {
                args.push("-m".into());
                args.push(parent.to_string());
            }
            args.push(str_field("commitHash").into());
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "revertCommit" => {
            let mut args = vec!["revert".into(), "--no-edit".into()];
            let parent = message
                .get("parentIndex")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            if parent > 0 {
                args.push("-m".into());
                args.push(parent.to_string());
            }
            args.push(str_field("commitHash").into());
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "resetToCommit" => {
            let mode = match str_field("resetMode") {
                "soft" => "--soft",
                "hard" => "--hard",
                _ => "--mixed",
            };
            run(
                vec!["reset".into(), mode.into(), str_field("commitHash").into()],
                DEFAULT_TIMEOUT_MS,
            )
        }
        "addTag" => {
            let mut args = vec!["tag".into()];
            if bool_field("force") {
                args.push("-f".into());
            }
            if bool_field("lightweight") {
                args.push(str_field("tagName").into());
                args.push(str_field("commitHash").into());
            } else {
                args.push("-a".into());
                args.push(str_field("tagName").into());
                args.push(str_field("commitHash").into());
                args.push("-m".into());
                args.push(str_field("message").into());
            }
            run(args, DEFAULT_TIMEOUT_MS)
        }
        "deleteTag" => run(
            vec!["tag".into(), "-d".into(), str_field("tagName").into()],
            DEFAULT_TIMEOUT_MS,
        ),
        "pushTag" => run(
            vec![
                "push".into(),
                str_field("remote").into(),
                str_field("tagName").into(),
            ],
            NETWORK_TIMEOUT_MS,
        ),
        "pushBranch" => {
            let mut args = vec!["push".into()];
            if bool_field("force") {
                args.push("--force-with-lease".into());
            }
            args.push(str_field("remote").into());
            args.push(str_field("branchName").into());
            run(args, NETWORK_TIMEOUT_MS)
        }
        "addRemote" => run(
            vec![
                "remote".into(),
                "add".into(),
                str_field("name").into(),
                str_field("url").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "renameRemote" => run(
            vec![
                "remote".into(),
                "rename".into(),
                str_field("oldName").into(),
                str_field("newName").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "removeRemote" => run(
            vec!["remote".into(), "remove".into(), str_field("name").into()],
            DEFAULT_TIMEOUT_MS,
        ),
        "setRemoteUrl" => run(
            vec![
                "remote".into(),
                "set-url".into(),
                str_field("name").into(),
                str_field("url").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "setDefaultRemote" => run(
            vec![
                "config".into(),
                "remote.pushDefault".into(),
                str_field("name").into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ),
        "setAuthorIdentity" => {
            let scope = if str_field("scope") == "global" {
                "global"
            } else {
                "local"
            };
            let [name_args, email_args] =
                author_identity_args(str_field("name"), str_field("email"), scope);
            if let Some(err) = run(name_args, DEFAULT_TIMEOUT_MS) {
                Some(err)
            } else {
                run(email_args, DEFAULT_TIMEOUT_MS)
            }
        }
        _ => return None,
    };

    Some(json!({ "command": command, "status": status }))
}

pub fn update_submodules(runner: &GitRunner, repo: &str) -> Option<String> {
    if repo.is_empty() {
        return Some("No repository is open.".into());
    }
    let res = runner.run_simple(
        repo,
        vec![
            "submodule".into(),
            "update".into(),
            "--init".into(),
            "--recursive".into(),
        ],
        Vec::new(),
        NETWORK_TIMEOUT_MS,
    );
    if res.is_ok() {
        None
    } else {
        Some(res.error_message())
    }
}

fn discard_files(
    runner: &GitRunner,
    repo: &str,
    files: Vec<String>,
    renamed_from: &str,
    untracked: bool,
) -> Option<String> {
    if files.is_empty() {
        return None;
    }
    if repo.is_empty() {
        return Some("No repository is open.".into());
    }
    let run = |args: Vec<String>, timeout_ms: u32| -> Option<String> {
        let res = runner.run_simple(repo, args, Vec::new(), timeout_ms);
        if res.is_ok() {
            None
        } else {
            Some(res.error_message())
        }
    };

    // The old path of a rename comes back before the new one goes,
    // so a failure loses nothing.
    if !renamed_from.is_empty() {
        if let Some(err) = run(
            vec![
                "checkout".into(),
                "--quiet".into(),
                "--".into(),
                renamed_from.into(),
            ],
            DEFAULT_TIMEOUT_MS,
        ) {
            return Some(err);
        }
    }

    if untracked {
        let mut args = vec!["clean".into(), "--quiet".into(), "--force".into(), "--".into()];
        args.extend(files);
        return run(args, DEFAULT_TIMEOUT_MS);
    }

    let submodules = submodule_paths(runner, repo, &files);
    let (sub_files, regular_files): (Vec<String>, Vec<String>) = files
        .into_iter()
        .partition(|path| submodules.contains(path));

    for sub in sub_files {
        let status_res = runner.run_simple(
            repo,
            vec![
                "-C".into(),
                sub.clone(),
                "status".into(),
                "--porcelain".into(),
            ],
            Vec::new(),
            DEFAULT_TIMEOUT_MS,
        );
        if !status_res.is_ok() {
            return Some(status_res.error_message());
        }
        if !String::from_utf8_lossy(&status_res.stdout).trim().is_empty() {
            return Some(format!(
                "Cannot discard submodule '{sub}' because it has uncommitted changes of its own. Commit, stash, or discard them inside the submodule first."
            ));
        }
        if let Some(err) = run(
            vec!["submodule".into(), "update".into(), "--".into(), sub],
            LONG_TIMEOUT_MS,
        ) {
            return Some(err);
        }
    }

    if regular_files.is_empty() {
        None
    } else {
        let mut args = vec!["checkout".into(), "--quiet".into(), "--".into()];
        args.extend(regular_files);
        run(args, DEFAULT_TIMEOUT_MS)
    }
}

fn submodule_paths(
    runner: &GitRunner,
    repo: &str,
    files: &[String],
) -> std::collections::HashSet<String> {
    let mut stage_args = vec![
        "ls-files".into(),
        "--stage".into(),
        "-z".into(),
        "--".into(),
    ];
    stage_args.extend(files.iter().cloned());
    let stage_res = runner.run_simple(repo, stage_args, Vec::new(), DEFAULT_TIMEOUT_MS);
    let mut submodules = std::collections::HashSet::new();
    if stage_res.is_ok() {
        let stdout = String::from_utf8_lossy(&stage_res.stdout);
        for entry in stdout.split('\0') {
            if entry.starts_with("160000 ") {
                if let Some((_, path)) = entry.split_once('\t') {
                    submodules.insert(path.to_string());
                }
            }
        }
    }
    submodules
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .current_dir(dir)
            .args(args)
            .output()
            .expect("git must run");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init_repo(dir: &Path) {
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.name", "Test"]);
        git(dir, &["config", "user.email", "test@example.com"]);
    }

    #[test]
    fn discard_files_restores_clean_submodule_and_refuses_dirty_submodule() {
        let sub_src = tempfile::tempdir().unwrap();
        init_repo(sub_src.path());
        git(sub_src.path(), &["commit", "--allow-empty", "-m", "sub 1"]);
        let recorded = git(sub_src.path(), &["rev-parse", "HEAD"]);
        git(sub_src.path(), &["commit", "--allow-empty", "-m", "sub 2"]);
        let second = git(sub_src.path(), &["rev-parse", "HEAD"]);

        let parent = tempfile::tempdir().unwrap();
        init_repo(parent.path());
        git(
            parent.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                sub_src.path().to_str().unwrap(),
                "sub",
            ],
        );
        git(parent.path(), &["-C", "sub", "checkout", &recorded]);
        git(parent.path(), &["add", "sub"]);
        git(parent.path(), &["commit", "-m", "pin submodule"]);

        // Move submodule to second commit and discard cleanly.
        git(parent.path(), &["-C", "sub", "checkout", &second]);
        let runner = GitRunner::new(4);
        let repo = parent.path().to_str().unwrap();
        let res = discard_files(&runner, repo, vec!["sub".into()], "", false);
        assert_eq!(res, None);
        assert_eq!(git(parent.path(), &["-C", "sub", "rev-parse", "HEAD"]), recorded);

        // Dirty submodule must be refused.
        std::fs::write(parent.path().join("sub").join("dirty.txt"), "wip\n").unwrap();
        let err = discard_files(&runner, repo, vec!["sub".into()], "", false).unwrap();
        assert!(err.contains("uncommitted changes of its own"), "unexpected error: {err}");
    }
}
