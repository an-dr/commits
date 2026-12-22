//! What a host can ask the core to do in the open repository.

use serde::Deserialize;

use crate::task::Task;
use crate::working_tree::{stage_files, working_tree_changes};

#[derive(Debug, Deserialize)]
#[serde(tag = "name", rename_all = "camelCase")]
pub enum Operation {
    StageFiles { files: Vec<String> },
    WorkingTreeChanges,
}

impl Operation {
    pub fn start(self) -> Task {
        match self {
            Operation::StageFiles { files } => Task::new(|system| stage_files(system, files)),
            Operation::WorkingTreeChanges => Task::new(working_tree_changes),
        }
    }
}
