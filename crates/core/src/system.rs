//! What the core needs from the system. The core only describes a request; the
//! host carries it out and hands the answer to the [`Task`](crate::task::Task).

use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap};
use std::future::{poll_fn, Future};
use std::rc::Rc;
use std::task::Poll;

use serde::{Deserialize, Serialize};

/// One Git command in the open repository.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommand {
    pub args: Vec<String>,
    /// What the command reads from its standard input.
    pub input: String,
    pub env: BTreeMap<String, String>,
    /// The command may ask for a password. The host gives it its prompt.
    pub credentials: bool,
    pub timeout_ms: u32,
    /// The output stays the same until the repository changes, so a host that
    /// watches the repository may keep it. It may know the command by `args`
    /// alone, so this is only for one without `input` or an `env` of its own.
    pub reusable: bool,
}

/// A large repository on a slow disk takes this long to read, a healthy one does not.
const READ_TIMEOUT_MS: u32 = 60_000;

impl GitCommand {
    /// A command that only reads. It takes no lock another Git program could be waiting for.
    pub fn read(args: &[&str]) -> Self {
        Self {
            args: args.iter().map(|arg| arg.to_string()).collect(),
            env: BTreeMap::from([("GIT_OPTIONAL_LOCKS".into(), "0".into())]),
            timeout_ms: READ_TIMEOUT_MS,
            ..Default::default()
        }
    }

    pub fn within(mut self, timeout_ms: u32) -> Self {
        self.timeout_ms = timeout_ms;
        self
    }

    pub fn reusable(mut self) -> Self {
        self.reusable = true;
        self
    }

    /// Git is not to download what a partial clone left out.
    pub fn without_downloads(mut self) -> Self {
        self.env.insert("GIT_NO_LAZY_FETCH".into(), "1".into());
        self
    }
}

/// How a Git command ended.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitOutput {
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
    /// Why the command did not run to its end, such as a time limit.
    pub failure: Option<String>,
}

impl GitOutput {
    /// The output, or the message to show when the command failed.
    pub fn text(self) -> Result<String, String> {
        if self.failure.is_none() && self.exit_code == 0 {
            return Ok(self.stdout);
        }
        let said = [self.failure.as_deref().unwrap_or(""), &self.stderr, &self.stdout];
        let said = said.into_iter().map(str::trim).find(|text| !text.is_empty());
        Err(said.map_or_else(|| format!("Git exited with code {}.", self.exit_code), str::to_string))
    }

    /// Like [`Self::text`], with the first line of the message only.
    pub fn first_line(self) -> Result<String, String> {
        self.text().map_err(|message| message.lines().next().unwrap_or_default().to_string())
    }

    /// The output, for a command whose failure means there is nothing to show.
    pub fn text_or_empty(self) -> String {
        self.text().unwrap_or_default()
    }
}

/// What the host is asked to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    Git(GitCommand),
    /// Copies the `index` file of this Git directory. Like `FilesExist` and
    /// `ReadGitFiles`, it is not confined to the repository, because a linked
    /// worktree or a submodule keeps its Git files elsewhere: pass only paths
    /// that Git printed, never one from the page. The host deletes the copy
    /// when the operation ends, however it ends.
    #[serde(rename_all = "camelCase")]
    CopyIndex { git_dir: String },
    /// Which of these files or folders exist. A path is relative to the
    /// repository, or absolute where Git names it so.
    FilesExist { paths: Vec<String> },
    /// Reads a file of the working tree. Here and in `ListFolder`, `WriteFile`,
    /// `MoveFile`, and `Delete`, a path is relative to the repository, and the
    /// host refuses one that leads out of it.
    #[serde(rename_all = "camelCase")]
    ReadFile { path: String, max_bytes: Option<u32> },
    /// Reads small files of the Git directory, at the paths Git gave.
    ReadGitFiles { paths: Vec<String> },
    /// The names of the files and folders in a folder.
    ListFolder { path: String },
    /// Replaces the file in one step, and creates the folders it is in.
    WriteFile { path: String, text: String },
    /// Moves a file, creates the folders it goes to, and never replaces one there.
    MoveFile { from: String, to: String },
    /// Deletes a file or an empty folder.
    Delete { path: String },
}

/// The host's answer to a [`Request`] of the same kind.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    Git(GitOutput),
    /// Where the copy is, or nothing when it could not be made.
    CopyIndex { path: Option<String> },
    FilesExist { exist: Vec<bool> },
    /// The text, with a replacement character for each byte that is not UTF-8,
    /// or nothing when the file is not there or is larger than asked for.
    ReadFile { text: Option<String> },
    ReadGitFiles { texts: Vec<Option<String>> },
    /// No names and no error when there is no such folder.
    ListFolder { names: Vec<String>, error: Option<String> },
    WriteFile { error: Option<String> },
    MoveFile { error: Option<String> },
    /// No error when there was nothing to delete.
    Delete { error: Option<String> },
}

#[derive(Default)]
pub(crate) struct Exchange {
    last_id: u32,
    pub(crate) requests: Vec<(u32, Request)>,
    pub(crate) answers: HashMap<u32, Answer>,
}

/// The interfaces to the host. A request is placed when its method is called,
/// not when the result is awaited, so requests made together run together.
#[derive(Clone, Default)]
pub struct System {
    pub(crate) exchange: Rc<RefCell<Exchange>>,
}

impl System {
    pub fn git(&self, command: GitCommand) -> impl Future<Output = GitOutput> {
        let answer = self.ask(Request::Git(command));
        async {
            match answer.await {
                Answer::Git(output) => output,
                other => panic!("a Git command was answered with {other:?}"),
            }
        }
    }

    pub fn copy_index(&self, git_dir: String) -> impl Future<Output = Option<String>> {
        let answer = self.ask(Request::CopyIndex { git_dir });
        async {
            match answer.await {
                Answer::CopyIndex { path } => path,
                other => panic!("a copy of the index was answered with {other:?}"),
            }
        }
    }

    pub fn files_exist(&self, paths: Vec<String>) -> impl Future<Output = Vec<bool>> {
        let answer = self.ask(Request::FilesExist { paths });
        async {
            match answer.await {
                Answer::FilesExist { exist } => exist,
                other => panic!("a check for files was answered with {other:?}"),
            }
        }
    }

    pub fn read_file(&self, path: String, max_bytes: Option<u32>) -> impl Future<Output = Option<String>> {
        let answer = self.ask(Request::ReadFile { path, max_bytes });
        async {
            match answer.await {
                Answer::ReadFile { text } => text,
                other => panic!("a read of a file was answered with {other:?}"),
            }
        }
    }

    pub fn read_git_files(&self, paths: Vec<String>) -> impl Future<Output = Vec<Option<String>>> {
        let answer = self.ask(Request::ReadGitFiles { paths });
        async {
            match answer.await {
                Answer::ReadGitFiles { texts } => texts,
                other => panic!("a read of Git's files was answered with {other:?}"),
            }
        }
    }

    pub fn list_folder(&self, path: String) -> impl Future<Output = Result<Vec<String>, String>> {
        let answer = self.ask(Request::ListFolder { path });
        async {
            match answer.await {
                Answer::ListFolder { names, error } => error.map_or(Ok(names), Err),
                other => panic!("a list of a folder was answered with {other:?}"),
            }
        }
    }

    pub fn write_file(&self, path: String, text: String) -> impl Future<Output = Result<(), String>> {
        let answer = self.ask(Request::WriteFile { path, text });
        async {
            match answer.await {
                Answer::WriteFile { error } => error.map_or(Ok(()), Err),
                other => panic!("a write of a file was answered with {other:?}"),
            }
        }
    }

    pub fn move_file(&self, from: String, to: String) -> impl Future<Output = Result<(), String>> {
        let answer = self.ask(Request::MoveFile { from, to });
        async {
            match answer.await {
                Answer::MoveFile { error } => error.map_or(Ok(()), Err),
                other => panic!("a move of a file was answered with {other:?}"),
            }
        }
    }

    pub fn delete(&self, path: String) -> impl Future<Output = Result<(), String>> {
        let answer = self.ask(Request::Delete { path });
        async {
            match answer.await {
                Answer::Delete { error } => error.map_or(Ok(()), Err),
                other => panic!("a deletion was answered with {other:?}"),
            }
        }
    }

    fn ask(&self, request: Request) -> impl Future<Output = Answer> {
        let mut exchange = self.exchange.borrow_mut();
        exchange.last_id += 1;
        let id = exchange.last_id;
        exchange.requests.push((id, request));
        let shared = Rc::clone(&self.exchange);
        poll_fn(move |_| match shared.borrow_mut().answers.remove(&id) {
            Some(answer) => Poll::Ready(answer),
            None => Poll::Pending,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_command_that_was_stopped_says_so_before_what_it_printed() {
        let output = GitOutput { failure: Some("Stopped.".into()), stderr: "half".into(), ..Default::default() };
        assert_eq!(output.text(), Err("Stopped.".into()));
        let silent = GitOutput { exit_code: 3, ..Default::default() };
        assert_eq!(silent.text(), Err("Git exited with code 3.".into()));
    }
}
