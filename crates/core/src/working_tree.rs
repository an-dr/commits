//! The working tree: what has changed, and staging it.

use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::git_parsers::{
    join_unstaged_renames, parse_numstat_counts, parse_working_tree_changes, GitWorkingTreeChange,
};
use crate::system::{GitCommand, System};

/// A large repository on a slow disk takes this long to read, a healthy one does not.
const READ_TIMEOUT_MS: u32 = 60_000;
/// Staging writes the content of every file, and stopping it can leave a lock behind.
const STAGE_TIMEOUT_MS: u32 = 120_000;
/// Beyond this many untracked files, looking for renames would cost more than it tells.
const MAX_RENAME_CANDIDATES: usize = 1000;

/// Stages whole files. The reply is the error to show, or null.
pub async fn stage_files(system: System, files: Vec<String>) -> Value {
    let mut args = strings(&["add", "--"]);
    args.extend(files.into_iter().filter(|file| !file.is_empty()));
    if args.len() == 2 {
        return json!("Nothing to do.");
    }
    let command = GitCommand { args, timeout_ms: STAGE_TIMEOUT_MS, ..Default::default() };
    json!(system.git(command).await.text().err())
}

/// Staged and unstaged entries of the working tree, with their line counts.
pub async fn working_tree_changes(system: System) -> Value {
    let numstat = ["diff", "--numstat", "--find-renames", "-z"];
    let status = system.git(read(&["status", "--porcelain=v2", "-z", "--untracked-files=all"]));
    let staged = system.git(read(&[&numstat[..], &["--cached"]].concat()));
    let unstaged = system.git(read(&numstat));

    let status = match status.await.text() {
        Ok(status) => status,
        Err(message) => {
            return json!({ "changes": [], "error": message.lines().next() });
        }
    };
    // Counts are decoration: a failed count leaves the entry without numbers.
    let staged = parse_numstat_counts(&staged.await.text().unwrap_or_default());
    let unstaged = parse_numstat_counts(&unstaged.await.text().unwrap_or_default());
    let changes = parse_working_tree_changes(&status, &staged, &unstaged);
    let renames = unstaged_renames(&system, &changes).await.unwrap_or_default();
    json!({ "changes": join_unstaged_renames(changes, &renames), "error": null })
}

/// The renames among unstaged deletions and untracked files, as a numstat
/// listing. Git compares only files its index knows, so the untracked ones are
/// added to a copy of the index; the repository's own index is never written.
/// Any failure means no renames, which leaves the two rows Git reported.
async fn unstaged_renames(system: &System, changes: &[GitWorkingTreeChange]) -> Option<String> {
    let untracked: Vec<&str> =
        changes.iter().filter(|c| c.status == "U").map(|c| c.path.as_str()).collect();
    let deleted = changes.iter().any(|c| !c.staged && c.status == "D");
    if !deleted || untracked.is_empty() || untracked.len() > MAX_RENAME_CANDIDATES {
        return None;
    }
    let git_dir = system.git(read(&["rev-parse", "--absolute-git-dir"])).await.text().ok()?;
    let index = system.copy_index(git_dir.trim_end_matches(['\r', '\n']).to_string()).await?;
    let on_copy = |args: &[&str], input: String| {
        let mut command = GitCommand { input, ..read(args) };
        command.env.insert("GIT_INDEX_FILE".into(), index.clone());
        system.git(command)
    };
    let add = ["--literal-pathspecs", "add", "--intent-to-add", "--pathspec-from-file=-", "--pathspec-file-nul"];
    on_copy(&add, untracked.join("\0")).await.text().ok()?;
    let diff = ["diff", "--numstat", "--find-renames", "--diff-filter=R", "-z"];
    on_copy(&diff, String::new()).await.text().ok()
}

/// A command that takes no lock another Git program could be waiting for.
fn read(args: &[&str]) -> GitCommand {
    GitCommand {
        args: strings(args),
        env: BTreeMap::from([("GIT_OPTIONAL_LOCKS".into(), "0".into())]),
        timeout_ms: READ_TIMEOUT_MS,
        ..Default::default()
    }
}

fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|arg| arg.to_string()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::system::{Answer, GitOutput, Request};
    use crate::task::{Step, Task};

    /// A host with prepared answers, looked up by the arguments of the command.
    /// Returns the reply and what was asked in each round.
    fn run(mut task: Task, git: &[(&str, Result<&str, &str>)], index: Option<&str>) -> (Value, Vec<Vec<Request>>) {
        let mut rounds = Vec::new();
        let mut answers = Vec::new();
        loop {
            let requests = match task.resume(answers) {
                Step::Done(reply) => return (reply, rounds),
                Step::Requests(requests) => requests,
            };
            answers = requests.iter().map(|(id, request)| (*id, answer(request, git, index))).collect();
            rounds.push(requests.into_iter().map(|(_, request)| request).collect());
        }
    }

    fn answer(request: &Request, git: &[(&str, Result<&str, &str>)], index: Option<&str>) -> Answer {
        let Request::Git(command) = request else {
            return Answer::CopyIndex { path: index.map(str::to_string) };
        };
        let args = command.args.join(" ");
        let (_, output) = git.iter().find(|(known, _)| *known == args).unwrap_or_else(|| panic!("git {args}"));
        Answer::Git(match output {
            Ok(stdout) => GitOutput { stdout: stdout.to_string(), ..Default::default() },
            Err(stderr) => GitOutput { exit_code: 128, stderr: stderr.to_string(), ..Default::default() },
        })
    }

    const STATUS: &str = "status --porcelain=v2 -z --untracked-files=all";
    const STAGED: &str = "diff --numstat --find-renames -z --cached";
    const UNSTAGED: &str = "diff --numstat --find-renames -z";
    const GIT_DIR: &str = "rev-parse --absolute-git-dir";
    const ADD: &str = "--literal-pathspecs add --intent-to-add --pathspec-from-file=- --pathspec-file-nul";
    const RENAMES: &str = "diff --numstat --find-renames --diff-filter=R -z";
    const MOVED: &str = "1 .D N... 100644 100644 000000 1 1 old.txt\0? new.txt\0? other.txt\0";

    fn moved<'a>(add: Result<&'a str, &'a str>) -> [(&'static str, Result<&'a str, &'a str>); 6] {
        [
            (STATUS, Ok(MOVED)),
            (STAGED, Ok("")),
            (UNSTAGED, Ok("0\t3\told.txt\0")),
            (GIT_DIR, Ok("/repo/.git\n")),
            (ADD, add),
            (RENAMES, Ok("1\t0\t\0old.txt\0new.txt\0")),
        ]
    }

    fn rows(reply: &Value) -> Vec<String> {
        let row = |c: &Value| format!("{}:{}", c["status"].as_str().unwrap(), c["path"].as_str().unwrap());
        reply["changes"].as_array().unwrap().iter().map(row).collect()
    }

    #[test]
    fn a_rename_is_found_through_a_copy_of_the_index() {
        let (reply, rounds) = run(Task::new(working_tree_changes), &moved(Ok("")), Some("/tmp/copy"));
        assert_eq!(rows(&reply), ["R:new.txt", "U:other.txt"]);

        assert_eq!(rounds.iter().map(Vec::len).collect::<Vec<_>>(), [3, 1, 1, 1, 1]);
        assert_eq!(rounds[2], [Request::CopyIndex { git_dir: "/repo/.git".into() }]);
        let Request::Git(add) = &rounds[3][0] else { panic!("{:?}", rounds[3]) };
        assert_eq!(add.input, "new.txt\0other.txt");
        // Whatever writes an index must write the copy.
        for round in &rounds[3..] {
            let Request::Git(command) = &round[0] else { panic!("{round:?}") };
            assert_eq!(command.env["GIT_INDEX_FILE"], "/tmp/copy");
        }
    }

    #[test]
    fn two_rows_stay_when_the_rename_cannot_be_read() {
        let separate = ["D:old.txt", "U:new.txt", "U:other.txt"];
        let (reply, rounds) = run(Task::new(working_tree_changes), &moved(Ok("")), None);
        assert_eq!((rows(&reply), rounds.len()), (separate.map(str::to_string).to_vec(), 3));
        let (reply, _) = run(Task::new(working_tree_changes), &moved(Err("fatal: no")), Some("/tmp/copy"));
        assert_eq!(rows(&reply), separate);
        assert_eq!(reply["error"], Value::Null);
    }

    #[test]
    fn a_failed_status_is_reported_and_a_failed_count_is_not() {
        let git = [(STATUS, Err("fatal: broken\nmore")), (STAGED, Ok("")), (UNSTAGED, Ok(""))];
        let (reply, _) = run(Task::new(working_tree_changes), &git, None);
        assert_eq!(reply, json!({ "changes": [], "error": "fatal: broken" }));

        let git = [(STATUS, Ok("? new.txt\0")), (STAGED, Err("no")), (UNSTAGED, Err("no"))];
        let (reply, rounds) = run(Task::new(working_tree_changes), &git, None);
        assert_eq!((rows(&reply), rounds.len()), (vec!["U:new.txt".to_string()], 1));
    }

    #[test]
    fn staging_names_files_after_the_separator_and_reports_why_it_failed() {
        let stage = |files: &[&str]| {
            let files = strings(files);
            Task::new(|system| stage_files(system, files))
        };
        assert_eq!(run(stage(&["--force", ""]), &[("add -- --force", Ok(""))], None).0, Value::Null);
        assert_eq!(run(stage(&["a"]), &[("add -- a", Err("fatal: locked\n"))], None).0, "fatal: locked");
        let (reply, rounds) = run(stage(&[""]), &[], None);
        assert_eq!((reply, rounds.len()), (json!("Nothing to do."), 0));
    }

    #[test]
    fn a_command_that_was_stopped_says_so_before_what_it_printed() {
        let output = GitOutput { failure: Some("Stopped.".into()), stderr: "half".into(), ..Default::default() };
        assert_eq!(output.text(), Err("Stopped.".into()));
        let silent = GitOutput { exit_code: 3, ..Default::default() };
        assert_eq!(silent.text(), Err("Git exited with code 3.".into()));
    }
}
