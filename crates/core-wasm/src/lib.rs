//! `commits-core` as one WebAssembly file, for the VS Code extension. Both
//! sides exchange JSON; `packages/core-backend/src/core.ts` is the other one.

use std::cell::RefCell;

use commits_core::git_parsers::{
    author_identity_args, parse_author_identity, parse_remotes, parse_submodule_entries,
    parse_upstreams,
};
use commits_core::operation::Operation;
use commits_core::system::Answer;
use commits_core::task::Task;
use serde::Deserialize;
use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
mod boundary;

#[derive(Deserialize)]
#[serde(tag = "name", rename_all = "camelCase")]
enum Call {
    ParseUpstreams { output: String },
    ParseRemotes { output: String },
    ParseSubmoduleEntries { output: String },
    ParseAuthorIdentity { output: String },
    AuthorIdentityArgs { user: String, email: String, scope: String },
}

/// Runs one call. A request it cannot read is a mistake in the caller.
pub fn answer(request: &str) -> String {
    let call = serde_json::from_str(request).expect("a call the core knows");
    let reply: Value = match call {
        Call::ParseUpstreams { output } => json!(parse_upstreams(&output)),
        Call::ParseRemotes { output } => json!(parse_remotes(&output)),
        Call::ParseSubmoduleEntries { output } => json!(parse_submodule_entries(&output)),
        Call::ParseAuthorIdentity { output } => json!(parse_author_identity(&output)),
        Call::AuthorIdentityArgs { user, email, scope } => {
            json!(author_identity_args(&user, &email, &scope))
        }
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
        let request = json!({ "name": "parseRemotes", "output": "b\thttps://b (fetch)\na\thttps://a (fetch)\n" });
        assert_eq!(answer(&request.to_string()), r#"{"a":"https://a","b":"https://b"}"#);
    }

    #[test]
    fn an_operation_stops_for_git_and_ends_with_its_reply() {
        let step: Value = serde_json::from_str(&start(r#"{"name":"stageFiles","files":["a"]}"#)).unwrap();
        let command = json!({ "kind": "git", "args": ["add", "--", "a"], "input": "", "env": {}, "credentials": false, "timeoutMs": 120_000 });
        assert_eq!(step, json!({ "requests": [[1, command]] }));
        let answer = r#"[[1,{"kind":"git","exitCode":1,"stdout":"","stderr":"no","failure":null}]]"#;
        assert_eq!(resume(answer), r#"{"done":"no"}"#);
    }
}
