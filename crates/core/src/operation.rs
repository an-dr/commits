//! What a host can ask the core to do in the open repository.

use serde::Deserialize;
use serde_json::json;

use crate::action::{run_action, Action};
use crate::blame::{blame, Blame};
use crate::query::{diff_base, run_query, Context, Query};
use crate::review_store::{review_store, ReviewStore};
use crate::status::repository_status;
use crate::task::Task;

#[derive(Debug, Deserialize)]
#[serde(tag = "name", rename_all = "camelCase")]
pub enum Operation {
    /// `message` is the page's own message.
    Action { message: Action },
    /// The same; the reply is the whole message for the page.
    Query { message: Query, context: Context },
    /// The commit that the changes from one commit to another start at. For the
    /// same commit twice, that is its first parent. The reply is its hash.
    DiffBase { from: String, to: String },
    /// Reads or writes review files. `message` is the page's own, and the reply
    /// is the whole message for the page.
    ReviewStore { message: ReviewStore },
    /// Who wrote each line of a file.
    Blame(Blame),
    /// The branch and the number of changes, for a status bar.
    RepositoryStatus,
}

impl Operation {
    pub fn start(self) -> Task {
        match self {
            Operation::Action { message } => Task::new(|system| run_action(system, message)),
            Operation::Query { message, context } => Task::new(|system| run_query(system, message, context)),
            Operation::ReviewStore { message } => Task::new(|system| review_store(system, message)),
            Operation::Blame(asked) => Task::new(|system| blame(system, asked)),
            Operation::RepositoryStatus => Task::new(repository_status),
            Operation::DiffBase { from, to } => {
                Task::new(|system| async move { json!(diff_base(&system, &from, &to).await) })
            }
        }
    }
}
