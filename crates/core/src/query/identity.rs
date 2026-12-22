//! Who the next commit is by.

use serde_json::{json, Value};

use crate::git_parsers::parse_author_identity;
use crate::system::{GitCommand, System};

/// The identity Git commits as here, and where each part is set.
pub async fn author_identity(system: System) -> Value {
    let args = ["config", "--show-scope", "--get-regexp", r"^user\.(name|email)$"];
    let output = system.git(GitCommand::read(&args)).await;
    // Git ends with 1 when neither is set.
    let (identity, error) = if output.failure.is_none() && output.exit_code == 1 {
        (parse_author_identity(""), None)
    } else {
        match output.first_line() {
            Ok(text) => (parse_author_identity(&text), None),
            Err(error) => (parse_author_identity(""), Some(error)),
        }
    };
    json!({
        "name": identity.name,
        "email": identity.email,
        "nameScope": identity.name_scope,
        "emailScope": identity.email_scope,
        "error": error,
    })
}
