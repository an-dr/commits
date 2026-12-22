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
}

/// What the host is asked to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Request {
    Git(GitCommand),
    /// Copies the `index` file of this Git directory. The host deletes the copy
    /// when the operation ends, however it ends.
    #[serde(rename_all = "camelCase")]
    CopyIndex { git_dir: String },
    /// Which of these files or folders exist. A path is relative to the
    /// repository, or absolute where Git names it so.
    FilesExist { paths: Vec<String> },
}

/// The host's answer to a [`Request`] of the same kind.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Answer {
    Git(GitOutput),
    /// Where the copy is, or nothing when it could not be made.
    CopyIndex { path: Option<String> },
    FilesExist { exist: Vec<bool> },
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
