//! What a host can ask the core to do in the open repository.

use serde::Deserialize;
use serde_json::json;

use crate::action::{run_action, Action};
use crate::query::{diff_base, run_query, working_tree_changes, Context, Query};
use crate::task::Task;

#[derive(Debug, Deserialize)]
#[serde(tag = "name", rename_all = "camelCase")]
pub enum Operation {
    /// `message` is the page's own message.
    Action { message: Action },
    /// The same; the reply is the whole message for the page.
    Query { message: Query, context: Context },
    WorkingTreeChanges,
    /// The commit that the changes from one commit to another start at. For the
    /// same commit twice, that is its first parent. The reply is its hash.
    DiffBase { from: String, to: String },
}

impl Operation {
    pub fn start(self) -> Task {
        match self {
            Operation::Action { message } => Task::new(|system| run_action(system, message)),
            Operation::Query { message, context } => Task::new(|system| run_query(system, message, context)),
            Operation::WorkingTreeChanges => Task::new(working_tree_changes),
            Operation::DiffBase { from, to } => {
                Task::new(|system| async move { json!(diff_base(&system, &from, &to).await) })
            }
        }
    }
}
