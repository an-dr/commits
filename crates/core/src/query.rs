//! Everything the page asks about a repository. One page message is one query,
//! and the reply is what the page receives.

mod branches;
mod changes;
mod commit;
mod history;
mod identity;
mod sizes;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::system::System;

/// The page messages that are queries.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "command", rename_all = "camelCase")]
pub enum Query {
    AuthorIdentity,
    CommitComparison(commit::Comparison),
    CommitDetails(commit::Commit),
    CommitFileStats(commit::Commit),
    CommitStats(sizes::CommitStats),
    LoadBranches(branches::LoadBranches),
    LoadCommits(history::LoadCommits),
    RemoteTags(branches::RemoteTags),
    /// A page message that is not a query.
    #[serde(other)]
    Unknown,
}

/// What a reply depends on beside the repository. The host knows it.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    /// The time, in seconds since 1970.
    pub now: i64,
    pub date_type: DateType,
    pub show_uncommitted_changes: bool,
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
        Query::LoadBranches(asked) => ("loadBranches", branches::load_branches(system, asked).await),
        Query::LoadCommits(asked) => ("loadCommits", history::load_commits(system, asked, context).await),
        Query::RemoteTags(asked) => ("remoteTags", branches::remote_tags(system, asked).await),
        Query::Unknown => panic!("a page message that is not a query"),
    };
    reply["command"] = json!(command);
    reply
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
                    Request::ReadFile { path } => Answer::ReadFile { text: read(&path) },
                    Request::CopyIndex { .. } => Answer::CopyIndex { path: None },
                };
                answers.push((id, answer));
            }
        }
    }
}
