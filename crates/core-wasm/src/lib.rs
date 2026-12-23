//! `commits-core` as one WebAssembly file, for the VS Code extension. Both
//! sides exchange JSON; `apps/vscode/src/core/core.ts` is the other one.

use std::cell::RefCell;

use commits_core::agent_instructions::{self, Change};
use commits_core::avatar::{gravatar_url, Unknown};
use commits_core::git_parsers::parse_submodule_entries;
use commits_core::operation::Operation;
use commits_core::query::failed_query;
use commits_core::system::Answer;
use commits_core::task::Task;
use serde::Deserialize;
use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
mod boundary;

#[derive(Deserialize)]
#[serde(tag = "name", rename_all = "camelCase", rename_all_fields = "camelCase")]
enum Call {
    ParseSubmoduleEntries { output: String },
    InspectAgentInstructions { agents_md: Option<String> },
    ChangeAgentInstructions { agents_md: Option<String>, change: Change },
    GravatarUrl { email: String, unknown: Unknown },
    FailedQuery { message: Value, error: String },
}

/// Runs one call. A request it cannot read is a mistake in the caller.
pub fn answer(request: &str) -> String {
    let call = serde_json::from_str(request).expect("a call the core knows");
    let reply: Value = match call {
        Call::ParseSubmoduleEntries { output } => json!(parse_submodule_entries(&output)),
        Call::InspectAgentInstructions { agents_md } => json!(agent_instructions::inspect(agents_md.as_deref())),
        Call::ChangeAgentInstructions { agents_md, change } => {
            match agent_instructions::change(agents_md.as_deref(), change) {
                Ok(text) => json!({ "text": text }),
                Err(error) => json!({ "error": error }),
            }
        }
        Call::GravatarUrl { email, unknown } => json!(gravatar_url(&email, unknown)),
        Call::FailedQuery { message, error } => json!(failed_query(&message, &error)),
    };
    reply.to_string()
}

thread_local! {
    /// The operation this instance runs. JavaScript uses an instance for each.
    static RUNNING: RefCell<Option<Task>> = const { RefCell::new(None) };
}

/// Starts an operation and returns its first step.
pub fn start(operation: &str) -> String {
    let operation: Operation = serde_json::from_str(operation).expect("an operation the core knows");
    RUNNING.set(Some(operation.start()));
    resume("[]")
}

/// Goes on with the answers to the last step's requests and returns the next step.
pub fn resume(answers: &str) -> String {
    let answers: Vec<(u32, Answer)> = serde_json::from_str(answers).expect("answers the core knows");
    RUNNING.with_borrow_mut(|task| {
        let step = task.as_mut().expect("a started operation").resume(answers);
        json!(step).to_string()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_a_call_by_name() {
        let request = json!({ "name": "parseSubmoduleEntries", "output": "-0123456 lib\n" });
        assert_eq!(answer(&request.to_string()), r#"[{"path":"lib","state":"uninitialized"}]"#);
    }

    #[test]
    fn an_operation_stops_for_git_and_ends_with_its_reply() {
        let step: Value = serde_json::from_str(&start(r#"{"name":"action","message":{"command":"stageFiles","files":["a"]}}"#)).unwrap();
        let command = json!({ "kind": "git", "args": ["add", "--", "a"], "input": "", "env": { "GIT_EDITOR": "true" }, "credentials": false, "reusable": false, "timeoutMs": 600_000 });
        assert_eq!(step, json!({ "requests": [[1, command]] }));
        let answer = r#"[[1,{"kind":"git","exitCode":1,"stdout":"","stderr":"no","failure":null}]]"#;
        assert_eq!(resume(answer), r#"{"done":"no"}"#);
    }
}
