//! Everything the page asks about a repository. One page message is one query,
//! and the reply is what the page receives.

mod branches;
mod changes;
mod commit;
mod diff;
mod history;
mod identity;
mod in_progress;
mod review;
mod sizes;
mod working_tree;

use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};

use crate::system::System;

pub use diff::diff_base;

/// The page messages that are queries.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "command", rename_all = "camelCase")]
pub enum Query {
    AuthorIdentity,
    CommitComparison(commit::Comparison),
    CommitDetails(commit::Commit),
    CommitFileStats(commit::Commit),
    CommitStats(sizes::CommitStats),
    FullDiffContent(diff::FullDiff),
    LoadBranches(branches::LoadBranches),
    LoadCommits(history::LoadCommits),
    RemoteTags(branches::RemoteTags),
    RepoInProgress,
    ReviewGit(review::ReviewGit),
    WorkingTreeChanges,
    /// A page message that is not a query. [`run_query`] answers it with an error only.
    #[serde(other)]
    Unknown,
}

/// What a reply depends on beside the repository. The host knows it. A setting
/// the user wrote by hand can hold anything, so a wrong value means the default.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// The time, in seconds since 1970.
    pub now: i64,
    #[serde(default, deserialize_with = "date_type")]
    pub date_type: DateType,
    #[serde(default = "shown", deserialize_with = "shown_unless_false")]
    pub show_uncommitted_changes: bool,
}

fn date_type<'de, D: Deserializer<'de>>(value: D) -> Result<DateType, D::Error> {
    Ok(DateType::deserialize(Value::deserialize(value)?).unwrap_or_default())
}

fn shown() -> bool {
    true
}

fn shown_unless_false<'de, D: Deserializer<'de>>(value: D) -> Result<bool, D::Error> {
    Ok(Value::deserialize(value)? != false)
}

/// Which of a commit's two dates the user wants to see.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize)]
pub enum DateType {
    #[default]
    #[serde(rename = "Author Date")]
    Author,
    #[serde(rename = "Commit Date")]
    Commit,
}

impl DateType {
    /// Its placeholder in a Git format.
    fn format(self) -> &'static str {
        match self {
            DateType::Author => "%at",
            DateType::Commit => "%ct",
        }
    }
}

/// Reads what the page asked for and returns the whole reply.
pub async fn run_query(system: System, query: Query, context: Context) -> Value {
    let (command, mut reply) = match query {
        Query::AuthorIdentity => ("authorIdentity", identity::author_identity(system).await),
        Query::CommitComparison(asked) => ("commitComparison", commit::comparison(&system, &asked).await),
        Query::CommitDetails(asked) => ("commitDetails", commit::details(system, asked, context.date_type).await),
        Query::CommitFileStats(asked) => ("commitFileStats", commit::file_stats(system, asked).await),
        Query::CommitStats(asked) => ("commitStats", sizes::commit_stats(system, asked).await),
        Query::FullDiffContent(asked) => ("fullDiffContent", diff::full_diff(system, asked).await),
        Query::LoadBranches(asked) => ("loadBranches", branches::load_branches(system, asked).await),
        Query::LoadCommits(asked) => ("loadCommits", history::load_commits(system, asked, context).await),
        Query::RemoteTags(asked) => ("remoteTags", branches::remote_tags(system, asked).await),
        Query::RepoInProgress => ("repoInProgress", in_progress::repo_in_progress(system).await),
        Query::ReviewGit(asked) => ("reviewGit", review::review_git(system, asked).await),
        Query::WorkingTreeChanges => ("workingTreeChanges", working_tree::working_tree_changes(system).await),
        Query::Unknown => return json!({ "error": "Unknown query." }),
    };
    reply["command"] = json!(command);
    reply
}

/// The reply to a query that could not be answered, so that the page does not
/// wait for one; nothing when the page shows no reply to this message.
pub fn failed_query(message: &Value, error: &str) -> Option<Value> {
    let hard = message["hard"] == true;
    let mut reply = match message["command"].as_str()? {
        "authorIdentity" => json!({ "name": "", "email": "", "nameScope": null, "emailScope": null, "error": error }),
        "commitComparison" => json!({ "fileChanges": [], "error": error }),
        "commitDetails" => json!({ "commitDetails": null }),
        "fullDiffContent" => diff::no_diff(),
        "loadBranches" => json!({ "branches": [], "head": null, "isRepo": true, "hard": hard }),
        "loadCommits" => {
            json!({ "commits": [], "head": null, "moreCommitsAvailable": false, "hard": hard, "error": error })
        }
        "repoInProgress" => json!({ "state": null }),
        "workingTreeChanges" => json!({ "changes": [], "error": error }),
        _ => return None,
    };
    reply["command"] = message["command"].clone();
    Some(reply)
}

/// What the page shows while no repository is open. It asks nothing else then.
pub fn without_repository(message: &Value) -> Option<Value> {
    let mut reply = failed_query(message, "No repository is open.")?;
    match message["command"].as_str()? {
        "loadBranches" => reply["isRepo"] = json!(false),
        // An empty graph, not a failure.
        "loadCommits" => drop(reply.as_object_mut()?.remove("error")),
        "authorIdentity" | "repoInProgress" | "workingTreeChanges" => {}
        _ => return None,
    }
    Some(reply)
}

/// A commit named by its hash, so it can be no option, range, or other syntax.
fn is_hash(value: &str) -> bool {
    (4..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

#[cfg(test)]
mod testing {
    use super::*;
    use crate::system::{Answer, GitCommand, GitOutput, Request};
    use crate::task::{Step, Task};

    /// Answers a query on a host that knows only `git` and `files`. Git
    /// commands are matched by their arguments, and an unknown one fails.
    pub fn ask(message: Value, context: Context, git: &[(&str, &str)], files: &[(&str, &str)]) -> (Value, Vec<GitCommand>) {
        let query = Query::deserialize(message).expect("a query");
        let mut task = Task::new(|system| run_query(system, query, context));
        let (mut answers, mut commands) = (Vec::new(), Vec::new());
        let read = |path: &String| files.iter().find(|(known, _)| known == path).map(|(_, text)| text.to_string());
        loop {
            let requests = match task.resume(std::mem::take(&mut answers)) {
                Step::Done(reply) => return (reply, commands),
                Step::Requests(requests) => requests,
            };
            for (id, request) in requests {
                let answer = match request {
                    Request::Git(command) => {
                        let args = command.args.join(" ");
                        let known = git.iter().find(|(known, _)| *known == args);
                        commands.push(command);
                        Answer::Git(match known {
                            Some((_, stdout)) => GitOutput { stdout: stdout.to_string(), ..Default::default() },
                            None => GitOutput { exit_code: 128, stderr: format!("fatal: {args}\nmore"), ..Default::default() },
                        })
                    }
                    Request::FilesExist { paths } => {
                        let known = |path: &String| files.iter().any(|(file, _)| file.starts_with(path.as_str()));
                        Answer::FilesExist { exist: paths.iter().map(known).collect() }
                    }
                    Request::ReadGitFiles { paths } => Answer::ReadGitFiles { texts: paths.iter().map(read).collect() },
                    Request::ReadFile { path, .. } => Answer::ReadFile { text: read(&path) },
                    Request::CopyIndex { .. } => Answer::CopyIndex { path: None },
                    other => panic!("a query asked for {other:?}"),
                };
                answers.push((id, answer));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_a_query_from_other_messages() {
        let read = |message| Query::deserialize(message);
        assert!(matches!(read(json!({ "command": "repoInProgress" })), Ok(Query::RepoInProgress)));
        assert!(matches!(read(json!({ "command": "stageFiles", "files": [] })), Ok(Query::Unknown)));
        assert!(read(json!({ "command": "commitDetails" })).is_err());
    }

    #[test]
    fn a_setting_with_a_wrong_value_counts_as_its_default() {
        let read = |context| Context::deserialize(context).unwrap();
        let chosen = read(json!({ "now": 1, "dateType": "Commit Date", "showUncommittedChanges": false }));
        assert_eq!((chosen.date_type, chosen.show_uncommitted_changes), (DateType::Commit, false));
        for (date, shown) in [(json!("commit date"), json!("false")), (json!(null), json!(null)), (json!(3), json!(0))] {
            let context = read(json!({ "now": 1, "dateType": date, "showUncommittedChanges": shown }));
            assert_eq!((context.date_type, context.show_uncommitted_changes), (DateType::Author, true));
        }
        let context = read(json!({ "now": 1 }));
        assert_eq!((context.date_type, context.show_uncommitted_changes), (DateType::Author, true));
    }

    #[test]
    fn a_failed_query_still_has_a_reply() {
        let reply = failed_query(&json!({ "command": "loadCommits", "hard": true }), "why").unwrap();
        assert_eq!((&reply["command"], &reply["error"], &reply["hard"]), (&json!("loadCommits"), &json!("why"), &json!(true)));
        assert_eq!(failed_query(&json!({ "command": "stageFiles" }), "why"), None);

        let closed = without_repository(&json!({ "command": "loadCommits" })).unwrap();
        assert_eq!((&closed["commits"], closed.get("error")), (&json!([]), None));
        assert_eq!(without_repository(&json!({ "command": "loadBranches" })).unwrap()["isRepo"], false);
        assert_eq!(without_repository(&json!({ "command": "commitDetails" })), None);

        let (reply, commands) = testing::ask(json!({ "command": "stageFiles" }), Context::default(), &[], &[]);
        assert_eq!((&reply["error"], commands.len()), (&json!("Unknown query."), 0));
    }

    #[test]
    fn a_hash_is_only_a_hash() {
        assert!(is_hash("4b825dc6") && is_hash("ABCD"));
        for other in ["", "abc", "HEAD", "--all", "abcd^", "abcd..ef01", "*"] {
            assert!(!is_hash(other), "{other}");
        }
    }
}
