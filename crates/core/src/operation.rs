//! What a host can ask the core to do in the open repository.

use serde::Deserialize;

use crate::action::{run_action, Action};
use crate::query::{run_query, Context, Query};
use crate::task::Task;
use crate::working_tree::working_tree_changes;

#[derive(Debug, Deserialize)]
#[serde(tag = "name", rename_all = "camelCase")]
pub enum Operation {
    /// `message` is the page's own message.
    Action { message: Action },
    /// The same; the reply is the whole message for the page.
    Query { message: Query, context: Context },
    WorkingTreeChanges,
}

impl Operation {
    pub fn start(self) -> Task {
        match self {
            Operation::Action { message } => Task::new(|system| run_action(system, message)),
            Operation::Query { message, context } => Task::new(|system| run_query(system, message, context)),
            Operation::WorkingTreeChanges => Task::new(working_tree_changes),
        }
    }
}
