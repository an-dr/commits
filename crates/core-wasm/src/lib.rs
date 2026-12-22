//! `commits-core` as one WebAssembly file, for the VS Code extension. Both
//! sides exchange JSON; `packages/core-backend/src/core.ts` is the other one.

use commits_core::git_parsers::{
    author_identity_args, join_unstaged_renames, parse_author_identity, parse_numstat_counts,
    parse_remotes, parse_submodule_entries, parse_upstreams, parse_working_tree_changes,
};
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
    /// `renames` is empty until the caller knows which files to compare.
    ParseWorkingTreeChanges { status: String, staged: String, unstaged: String, renames: String },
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
        Call::ParseWorkingTreeChanges { status, staged, unstaged, renames } => {
            let staged = parse_numstat_counts(&staged);
            let unstaged = parse_numstat_counts(&unstaged);
            let changes = parse_working_tree_changes(&status, &staged, &unstaged);
            json!(join_unstaged_renames(changes, &renames))
        }
    };
    reply.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_a_call_by_name() {
        let request = json!({ "name": "parseRemotes", "output": "b\thttps://b (fetch)\na\thttps://a (fetch)\n" });
        assert_eq!(answer(&request.to_string()), r#"{"a":"https://a","b":"https://b"}"#);
    }
}
