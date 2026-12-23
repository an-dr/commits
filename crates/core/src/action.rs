//! Everything that changes a repository: files, commits, branches, tags,
//! remotes, and submodules. One page message is one action.

use std::collections::HashSet;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::stopped::{find_stopped, Stopped};
use crate::system::{GitCommand, System};

/// Long enough for hooks and large checkouts: a command that is stopped half
/// way can leave a lock or an unfinished operation behind.
const LOCAL_TIMEOUT_MS: u32 = 600_000;
/// Longer than a password prompt waits for the user.
const REMOTE_TIMEOUT_MS: u32 = 1_200_000;

/// The page messages that are actions.
#[derive(Debug, Deserialize)]
#[serde(tag = "command", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Action {
    StageFiles { files: Vec<String> },
    UnstageFiles { files: Vec<String> },
    /// `renamed_from` is the old path of a rename that is not staged.
    DiscardFiles { files: Vec<String>, untracked: bool, renamed_from: Option<String> },
    CleanWorkingTree {
        stash: bool,
        stash_message: String,
        revert_tracked: bool,
        clean_untracked: bool,
        reset_submodules: bool,
    },
    CommitChanges { message: String, amend: bool, author: Option<String> },
    SetAuthorIdentity { name: String, email: String, scope: Scope },
    CreateBranch { branch_name: String, commit_hash: String, force: bool },
    CheckoutBranch { branch_name: String, remote_branch: Option<String> },
    RenameBranch { old_name: String, new_name: String },
    DeleteBranch { branch_name: String, force_delete: bool },
    PruneLocalBranches {
        fetch_prune: bool,
        delete_gone: bool,
        delete_merged: bool,
        force_delete_gone: bool,
    },
    AddTag { tag_name: String, commit_hash: String, lightweight: bool, message: String, force: bool },
    DeleteTag { tag_name: String },
    CheckoutCommit { commit_hash: String },
    CherrypickCommit { commit_hash: String, parent_index: u32 },
    RevertCommit { commit_hash: String, parent_index: u32 },
    ResetToCommit { commit_hash: String, reset_mode: ResetMode },
    MergeBranch { branch_name: String, create_new_commit: bool },
    MergeCommit { commit_hash: String, create_new_commit: bool },
    Rebase { commit_hash: String, ignore_date: bool },
    InProgressAction { operation_type: Stopped, action: Resolution },
    RemoteOperation { operation: RemoteOperation },
    PushTag { tag_name: String, remote: String },
    PushBranch { branch_name: String, remote: String, force: bool },
    PullBranch { branch_name: String, remote: String },
    DeleteRemoteBranch { branch_name: String, remote: String },
    AddRemote { name: String, url: String },
    RenameRemote { old_name: String, new_name: String },
    RemoveRemote { name: String },
    SetRemoteUrl { name: String, url: String },
    SetDefaultRemote { name: String },
    SubmoduleUpdate,
    /// A page message that is not an action.
    #[serde(other)]
    Unknown,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    Local,
    Global,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResetMode {
    Soft,
    Mixed,
    Hard,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RemoteOperation {
    Fetch,
    Pull,
    Push,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Resolution {
    Continue,
    Abort,
}

/// Runs one action. The reply is the error to show, or null. An action with
/// several commands stops at the first failure and rolls nothing back.
pub async fn run_action(system: System, action: Action) -> Value {
    json!(Git(system).perform(action).await.err())
}

type Outcome = Result<(), String>;

struct Git(System);

impl Git {
    async fn perform(&self, action: Action) -> Outcome {
        match action {
            Action::StageFiles { files } => self.local_on(&["add"], &named(files)?).await,
            // Leaves the working tree untouched, which is what unstaging means.
            Action::UnstageFiles { files } => {
                self.local_on(&["reset", "--quiet", "HEAD"], &named(files)?).await
            }
            Action::DiscardFiles { files, untracked, renamed_from } => {
                self.discard(named(files)?, untracked, renamed_from).await
            }
            Action::CleanWorkingTree {
                stash,
                stash_message,
                revert_tracked,
                clean_untracked,
                reset_submodules,
            } => {
                if stash {
                    let mut args = vec!["stash", "push"];
                    args.extend(clean_untracked.then_some("--include-untracked"));
                    let message = stash_message.trim();
                    if !message.is_empty() {
                        args.extend(["--message", message]);
                    }
                    self.local(&args).await?;
                }
                if revert_tracked {
                    self.local(&["reset", "--hard", "HEAD"]).await?;
                }
                if clean_untracked {
                    self.local(&["clean", "-fd"]).await?;
                }
                if reset_submodules {
                    let args = ["submodule", "update", "--init", "--recursive", "--force"];
                    self.remote(&args).await?;
                }
                Ok(())
            }
            Action::CommitChanges { message, amend, author } => {
                let message = message.trim();
                if message.is_empty() {
                    return Err("A commit needs a message.".into());
                }
                let mut args = vec!["commit"];
                args.extend(amend.then_some("--amend"));
                if let Some(author) = author.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
                    args.extend(["--author", author]);
                }
                args.extend(["--message", message]);
                self.local(&args).await
            }
            Action::SetAuthorIdentity { name, email, scope } => {
                let scope = match scope {
                    Scope::Local => "--local",
                    Scope::Global => "--global",
                };
                self.local(&["config", scope, "user.name", name.trim()]).await?;
                self.local(&["config", scope, "user.email", email.trim()]).await
            }
            Action::CreateBranch { branch_name, commit_hash, force } => {
                let mut args = vec!["branch"];
                args.extend(force.then_some("-f"));
                args.extend([branch_name.as_str(), &commit_hash]);
                self.local(&args).await
            }
            Action::CheckoutBranch { branch_name, remote_branch } => {
                match remote_branch.as_deref().filter(|name| !name.is_empty()) {
                    Some(start) => self.local(&["checkout", "-b", &branch_name, start]).await,
                    None => self.local(&["checkout", &branch_name]).await,
                }
            }
            Action::RenameBranch { old_name, new_name } => {
                self.local(&["branch", "-m", &old_name, &new_name]).await
            }
            Action::DeleteBranch { branch_name, force_delete } => {
                self.delete_branch(&branch_name, force_delete).await
            }
            Action::PruneLocalBranches { fetch_prune, delete_gone, delete_merged, force_delete_gone } => {
                if fetch_prune {
                    self.remote(&["fetch", "--all", "--prune"]).await?;
                }
                self.prune(delete_gone, delete_merged, force_delete_gone).await
            }
            Action::AddTag { tag_name, commit_hash, lightweight, message, force } => {
                let mut args = vec!["tag"];
                args.extend(force.then_some("-f"));
                if !lightweight {
                    args.extend(["-a", "-m", &message]);
                }
                args.extend([tag_name.as_str(), &commit_hash]);
                self.local(&args).await
            }
            Action::DeleteTag { tag_name } => self.local(&["tag", "-d", &tag_name]).await,
            Action::CheckoutCommit { commit_hash } => self.local(&["checkout", &commit_hash]).await,
            Action::CherrypickCommit { commit_hash, parent_index } => {
                self.with_parent(&["cherry-pick"], &commit_hash, parent_index).await
            }
            Action::RevertCommit { commit_hash, parent_index } => {
                self.with_parent(&["revert", "--no-edit"], &commit_hash, parent_index).await
            }
            Action::ResetToCommit { commit_hash, reset_mode } => {
                let mode = match reset_mode {
                    ResetMode::Soft => "--soft",
                    ResetMode::Mixed => "--mixed",
                    ResetMode::Hard => "--hard",
                };
                self.local(&["reset", mode, &commit_hash]).await
            }
            Action::MergeBranch { branch_name: from, create_new_commit }
            | Action::MergeCommit { commit_hash: from, create_new_commit } => {
                let mut args = vec!["merge", &from];
                args.extend(create_new_commit.then_some("--no-ff"));
                self.local(&args).await
            }
            // `--ignore-date` dates the rewritten commits now, so that they sort
            // after the ones they follow.
            Action::Rebase { commit_hash, ignore_date } => {
                let mut args = vec!["rebase", &commit_hash];
                args.extend(ignore_date.then_some("--ignore-date"));
                self.local(&args).await
            }
            Action::InProgressAction { operation_type, action } => {
                self.resolve(operation_type, action).await
            }
            Action::RemoteOperation { operation } => match operation {
                RemoteOperation::Fetch => self.remote(&["fetch", "--all"]).await,
                RemoteOperation::Pull => self.remote(&["pull"]).await,
                RemoteOperation::Push => self.remote(&["push"]).await,
            },
            Action::PushTag { tag_name, remote } => self.remote(&["push", &remote, &tag_name]).await,
            Action::PushBranch { branch_name, remote, force } => {
                let mut args = vec!["push"];
                args.extend(force.then_some("--force-with-lease"));
                args.extend([remote.as_str(), &branch_name]);
                self.remote(&args).await
            }
            Action::PullBranch { branch_name, remote } => {
                self.remote(&["pull", &remote, &branch_name]).await
            }
            Action::DeleteRemoteBranch { branch_name, remote } => {
                self.remote(&["push", &remote, "--delete", &branch_name]).await
            }
            Action::AddRemote { name, url } => self.local(&["remote", "add", &name, &url]).await,
            Action::RenameRemote { old_name, new_name } => {
                self.local(&["remote", "rename", &old_name, &new_name]).await
            }
            Action::RemoveRemote { name } => self.local(&["remote", "remove", &name]).await,
            Action::SetRemoteUrl { name, url } => {
                self.local(&["remote", "set-url", &name, &url]).await
            }
            // What a plain push uses for a branch without an upstream.
            Action::SetDefaultRemote { name } => {
                self.local(&["config", "remote.pushDefault", &name]).await
            }
            // One command for the whole tree: a submodule shows its own
            // submodules only once it is initialized.
            Action::SubmoduleUpdate => {
                self.remote(&["submodule", "update", "--init", "--recursive"]).await
            }
            Action::Unknown => Err("Unknown action.".into()),
        }
    }

    /// Restores files from the index, so what is staged survives. An untracked
    /// file has no earlier version, so it is deleted. The old path of a rename
    /// comes back before the new one goes, so a failure loses nothing.
    async fn discard(&self, files: Vec<String>, untracked: bool, renamed_from: Option<String>) -> Outcome {
        let restore = ["checkout", "--quiet"];
        if let Some(old) = renamed_from.filter(|path| !path.is_empty()) {
            self.local_on(&restore, &[old]).await?;
        }
        if untracked {
            return self.local_on(&["clean", "--quiet", "--force"], &files).await;
        }
        let listed = self.output_on(&["ls-files", "--stage", "-z"], &files).await?;
        let submodules: HashSet<&str> = listed
            .split('\0')
            .filter(|entry| entry.starts_with("160000 "))
            .filter_map(|entry| Some(entry.split_once('\t')?.1))
            .collect();
        let (submodules, files): (Vec<String>, Vec<String>) =
            files.into_iter().partition(|file| submodules.contains(file.as_str()));
        for path in submodules {
            if !self.output(&["-C", &path, "status", "--porcelain"]).await?.trim().is_empty() {
                return Err(format!(
                    "Cannot discard submodule '{path}' because it has uncommitted changes of its own. Commit, stash, or discard them inside the submodule first."
                ));
            }
            self.remote(&["submodule", "update", "--", &path]).await?;
        }
        if files.is_empty() {
            return Ok(());
        }
        self.local_on(&restore, &files).await
    }

    /// Deletes local branches whose upstream is gone, or that are merged into
    /// the checked-out one. Tries every branch and reports those Git refused.
    async fn prune(&self, gone: bool, merged: bool, force_gone: bool) -> Outcome {
        if !gone && !merged {
            return Ok(());
        }
        let current = self.output(&["rev-parse", "--abbrev-ref", "HEAD"]).await?;
        let current = current.trim();
        let mut doomed: Vec<(String, bool)> = Vec::new();
        if gone {
            let format = "--format=%(refname:short)\t%(upstream:track)";
            let listed = self.output(&["for-each-ref", format, "refs/heads"]).await?;
            let branches = listed.lines().filter_map(|line| line.trim_end().strip_suffix("\t[gone]"));
            doomed.extend(branches.filter(|name| *name != current).map(|name| (name.to_string(), force_gone)));
        }
        if merged {
            let listed = self.output(&["branch", "--merged", "HEAD", "--format=%(refname:short)"]).await?;
            for name in listed.lines().map(str::trim) {
                let kept = ["", current, "main", "master"].contains(&name);
                if !kept && !doomed.iter().any(|(known, _)| known == name) {
                    doomed.push((name.to_string(), false));
                }
            }
        }
        let mut refused = Vec::new();
        for (name, force) in doomed {
            if let Err(message) = self.delete_branch(&name, force).await {
                refused.push(format!("{name}: {message}"));
            }
        }
        if refused.is_empty() { Ok(()) } else { Err(refused.join("\n")) }
    }

    /// Continues or aborts what Git stopped in, if it still is what the page showed.
    async fn resolve(&self, shown: Stopped, resolution: Resolution) -> Outcome {
        let found = find_stopped(&self.0).await?;
        if found.map(|found| found.operation) != Some(shown) {
            return Err("The repository operation has changed. Refresh and try again.".into());
        }
        let command = match shown {
            Stopped::Rebase => "rebase",
            Stopped::CherryPick => "cherry-pick",
            Stopped::Revert => "revert",
            Stopped::Merge => "merge",
        };
        let resolution = match resolution {
            Resolution::Continue => "--continue",
            Resolution::Abort => "--abort",
        };
        self.local(&[command, resolution]).await
    }

    async fn delete_branch(&self, name: &str, force: bool) -> Outcome {
        self.local(&["branch", if force { "-D" } else { "-d" }, name]).await
    }

    /// `parent` counts from 1 and picks the side of a merge commit; 0 is for other commits.
    async fn with_parent(&self, command: &[&str], commit: &str, parent: u32) -> Outcome {
        let parent = parent.to_string();
        let mut args = command.to_vec();
        if parent != "0" {
            args.extend(["-m", &parent]);
        }
        args.push(commit);
        self.local(&args).await
    }

    async fn local(&self, args: &[&str]) -> Outcome {
        self.output(args).await.map(drop)
    }

    /// A command on files, which follow `--` so that no path is read as an option.
    async fn local_on(&self, args: &[&str], files: &[String]) -> Outcome {
        self.output_on(args, files).await.map(drop)
    }

    /// A command that may connect to a remote, and so may ask for a password.
    async fn remote(&self, args: &[&str]) -> Outcome {
        self.run(owned(args), true).await.map(drop)
    }

    /// What a command printed, whether it changes the repository or only reads it.
    async fn output(&self, args: &[&str]) -> Result<String, String> {
        self.run(owned(args), false).await
    }

    async fn output_on(&self, args: &[&str], files: &[String]) -> Result<String, String> {
        let mut args = owned(args);
        args.push("--".into());
        args.extend_from_slice(files);
        self.run(args, false).await
    }

    async fn run(&self, args: Vec<String>, credentials: bool) -> Result<String, String> {
        let timeout_ms = if credentials { REMOTE_TIMEOUT_MS } else { LOCAL_TIMEOUT_MS };
        // Git keeps the message it prepared: neither product has an editor to
        // show, and without one a merge or rebase could not continue.
        let env = [("GIT_EDITOR".to_string(), "true".to_string())].into();
        self.0.git(GitCommand { args, env, credentials, timeout_ms, ..Default::default() }).await.text()
    }
}

fn named(files: Vec<String>) -> Result<Vec<String>, String> {
    let files: Vec<String> = files.into_iter().filter(|file| !file.is_empty()).collect();
    if files.is_empty() { Err("Nothing to do.".into()) } else { Ok(files) }
}

fn owned(args: &[&str]) -> Vec<String> {
    args.iter().map(|arg| arg.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::system::{Answer, GitOutput, Request};
    use crate::task::{Step, Task};

    /// Runs an action on a host where the commands named in `git` answer as
    /// given and every other one succeeds silently. Returns the reply and the
    /// commands, a `*` marking those that may ask for a password.
    fn run(message: Value, git: &[(&str, Result<&str, &str>)], existing: &[&str]) -> (Value, Vec<String>) {
        let action: Action = serde_json::from_value(message).unwrap();
        let mut task = Task::new(|system| run_action(system, action));
        let (mut answers, mut commands) = (Vec::new(), Vec::new());
        loop {
            let requests = match task.resume(answers) {
                Step::Done(reply) => return (reply, commands),
                Step::Requests(requests) => requests,
            };
            answers = Vec::new();
            for (id, request) in requests {
                let answer = match request {
                    Request::Git(command) => {
                        // A command that may change something has no editor; one that only reads takes no lock.
                        assert!(command.env.contains_key("GIT_OPTIONAL_LOCKS") || command.env["GIT_EDITOR"] == "true");
                        let args = command.args.join(" ");
                        let known = git.iter().find(|(known, _)| *known == args).map(|(_, output)| *output);
                        commands.push(if command.credentials { format!("*{args}") } else { args });
                        Answer::Git(match known.unwrap_or(Ok("")) {
                            Ok(stdout) => GitOutput { stdout: stdout.into(), ..Default::default() },
                            Err(stderr) => GitOutput { exit_code: 1, stderr: stderr.into(), ..Default::default() },
                        })
                    }
                    Request::FilesExist { paths } => Answer::FilesExist {
                        exist: paths.iter().map(|path| existing.contains(&path.as_str())).collect(),
                    },
                    other => panic!("{other:?}"),
                };
                answers.push((id, answer));
            }
        }
    }

    fn commands(message: Value) -> Vec<String> {
        let (reply, commands) = run(message, &[], &[]);
        assert_eq!(reply, Value::Null);
        commands
    }

    #[test]
    fn a_choice_in_the_message_becomes_an_option() {
        let tag = |lightweight: bool, force: bool| {
            json!({ "command": "addTag", "tagName": "v1", "commitHash": "abc", "message": "note", "lightweight": lightweight, "force": force })
        };
        assert_eq!(commands(tag(true, false)), ["tag v1 abc"]);
        assert_eq!(commands(tag(false, true)), ["tag -f -a -m note v1 abc"]);

        let pick = |parent: u32| json!({ "command": "cherrypickCommit", "commitHash": "abc", "parentIndex": parent });
        assert_eq!(commands(pick(0)), ["cherry-pick abc"]);
        assert_eq!(commands(pick(2)), ["cherry-pick -m 2 abc"]);

        let push = json!({ "command": "pushBranch", "branchName": "b", "remote": "r", "force": true });
        assert_eq!(commands(push), ["*push --force-with-lease r b"]);
        let commit = json!({ "command": "commitChanges", "message": " text ", "amend": true, "author": " A <a> " });
        assert_eq!(commands(commit), ["commit --amend --author A <a> --message text"]);
    }

    #[test]
    fn only_commands_that_connect_may_ask_for_a_password() {
        let prune = json!({ "command": "pruneLocalBranches", "fetchPrune": true, "deleteGone": true, "deleteMerged": false, "forceDeleteGone": false });
        let ran = commands(prune);
        assert_eq!(ran[0], "*fetch --all --prune");
        assert!(ran[1..].iter().all(|command| !command.starts_with('*')), "{ran:?}");
        for (message, command) in [
            (json!({ "command": "submoduleUpdate" }), "*submodule update --init --recursive"),
            (json!({ "command": "remoteOperation", "operation": "fetch" }), "*fetch --all"),
            (json!({ "command": "remoteOperation", "operation": "pull" }), "*pull"),
            (json!({ "command": "remoteOperation", "operation": "push" }), "*push"),
            (json!({ "command": "pushTag", "tagName": "v1", "remote": "r" }), "*push r v1"),
            (json!({ "command": "pushBranch", "branchName": "b", "remote": "r", "force": false }), "*push r b"),
            (json!({ "command": "pullBranch", "branchName": "b", "remote": "r" }), "*pull r b"),
            (json!({ "command": "deleteRemoteBranch", "branchName": "b", "remote": "r" }), "*push r --delete b"),
        ] {
            assert_eq!(commands(message), [command]);
        }
    }

    #[test]
    fn an_identity_is_set_where_the_user_chose() {
        for scope in ["local", "global"] {
            let message = json!({ "command": "setAuthorIdentity", "name": " A B ", "email": " a@b ", "scope": scope });
            assert_eq!(commands(message), [format!("config --{scope} user.name A B"), format!("config --{scope} user.email a@b")]);
        }
    }

    #[test]
    fn cleaning_stops_at_the_first_failure() {
        let clean = json!({ "command": "cleanWorkingTree", "stash": true, "stashMessage": " wip ", "revertTracked": true, "cleanUntracked": true, "resetSubmodules": true });
        let stash = "stash push --include-untracked --message wip";
        assert_eq!(commands(clean.clone()), [stash, "reset --hard HEAD", "clean -fd", "*submodule update --init --recursive --force"]);
        assert_eq!(run(clean, &[(stash, Err("no space"))], &[]), (json!("no space"), vec![stash.to_string()]));
    }

    #[test]
    fn pruning_keeps_the_current_and_main_branches_and_lists_what_git_refused() {
        let prune = json!({ "command": "pruneLocalBranches", "fetchPrune": false, "deleteGone": true, "deleteMerged": true, "forceDeleteGone": true });
        let git = [
            ("rev-parse --abbrev-ref HEAD", Ok("here\n")),
            ("for-each-ref --format=%(refname:short)\t%(upstream:track) refs/heads", Ok("here\t[gone]\nold\t[gone]\nnew\t[ahead 1]\nplain\t\n")),
            ("branch --merged HEAD --format=%(refname:short)", Ok("here\nmain\nmaster\nold\ndone\nbusy\n")),
            ("branch -d done", Err("not now")),
            ("branch -d busy", Err("in use")),
        ];
        let (reply, ran) = run(prune, &git, &[]);
        assert_eq!(reply, "done: not now\nbusy: in use");
        assert_eq!(ran[3..], ["branch -D old", "branch -d done", "branch -d busy"]);
    }

    #[test]
    fn discarding_restores_a_rename_first_and_keeps_work_in_a_submodule() {
        let discard = json!({ "command": "discardFiles", "files": ["new"], "untracked": true, "renamedFrom": "old" });
        assert_eq!(commands(discard), ["checkout --quiet -- old", "clean --quiet --force -- new"]);

        let discard = json!({ "command": "discardFiles", "files": ["a", "sub"], "untracked": false });
        let listed = ("ls-files --stage -z -- a sub", Ok("100644 1 0\ta\x00160000 2 0\tsub\0"));
        let (reply, ran) = run(discard.clone(), &[listed], &[]);
        assert_eq!(reply, Value::Null);
        assert_eq!(ran[1..], ["-C sub status --porcelain", "*submodule update -- sub", "checkout --quiet -- a"]);

        let (reply, ran) = run(discard, &[listed, ("-C sub status --porcelain", Ok(" M x\n"))], &[]);
        assert!(reply.as_str().unwrap().contains("uncommitted changes of its own"), "{reply}");
        assert_eq!(ran.len(), 2);
    }

    #[test]
    fn a_stopped_operation_is_resolved_only_while_it_is_the_one_shown() {
        let paths = "rev-parse --git-path rebase-merge --git-path rebase-apply --git-path rebase-apply/applying --git-path CHERRY_PICK_HEAD --git-path REVERT_HEAD --git-path MERGE_HEAD";
        let git = [(paths, Ok("g/rm\ng/ra\ng/am\ng/cp\ng/rv\ng/mh\n"))];
        let resolve = |shown: &str, action: &str, existing: &[&str]| {
            run(json!({ "command": "inProgressAction", "operationType": shown, "action": action }), &git, existing)
        };
        for (shown, marker) in [("rebase", "g/ra"), ("cherry-pick", "g/cp"), ("revert", "g/rv"), ("merge", "g/mh")] {
            for action in ["continue", "abort"] {
                let (reply, ran) = resolve(shown, action, &[marker]);
                assert_eq!((reply, &ran[1..]), (Value::Null, &[format!("{shown} --{action}")][..]));
            }
        }
        // A rebase that stopped while it picked a commit has both markers.
        let (reply, ran) = resolve("rebase", "abort", &["g/rm", "g/cp"]);
        assert_eq!((reply, ran[1].as_str()), (Value::Null, "rebase --abort"));
        // The last one is `git am`, which shares a folder with a rebase.
        for (shown, existing) in [("cherry-pick", &["g/rm", "g/cp"][..]), ("cherry-pick", &[]), ("rebase", &["g/ra", "g/am"])] {
            let (reply, ran) = resolve(shown, "abort", existing);
            assert!(reply.as_str().unwrap().contains("has changed"), "{reply}");
            assert_eq!(ran.len(), 1);
        }
    }

    #[test]
    fn a_message_without_what_it_needs_runs_nothing() {
        let nothing = |message: Value| run(message, &[], &[]);
        for command in ["stageFiles", "unstageFiles", "discardFiles"] {
            let message = json!({ "command": command, "files": [""], "untracked": false });
            assert_eq!(nothing(message), (json!("Nothing to do."), vec![]));
        }
        let commit = json!({ "command": "commitChanges", "message": " \n", "amend": false });
        assert_eq!(nothing(commit), (json!("A commit needs a message."), vec![]));
        assert_eq!(nothing(json!({ "command": "somethingElse" })), (json!("Unknown action."), vec![]));
        let unknown = json!({ "command": "inProgressAction", "operationType": "merge", "action": "exec=calc" });
        assert!(serde_json::from_value::<Action>(unknown).is_err());
    }
}
