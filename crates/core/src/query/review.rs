//! The small Git reads a review needs beyond diffs. Docs: ADR-027

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::commit::compare_revisions;
use crate::system::{GitCommand, System};

const INVALID: &str = "Invalid revision.";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewGit {
    #[serde(default)]
    request_id: Value,
    op: String,
    /// What the operation is about.
    #[serde(flatten)]
    about: Map<String, Value>,
}

impl ReviewGit {
    /// A revision the page named. Nothing else reaches Git as one.
    fn revision(&self, name: &str) -> Result<&str, String> {
        self.about.get(name).and_then(Value::as_str).filter(|value| is_ref_like(value)).ok_or(INVALID.to_string())
    }
}

pub async fn review_git(system: System, asked: ReviewGit) -> Value {
    let mut reply = json!({ "requestId": asked.request_id, "op": asked.op, "error": null });
    match answer(&system, &asked).await {
        Ok((name, value)) => reply[name] = value,
        Err(error) => reply["error"] = json!(error),
    }
    reply
}

/// The answer and the name of its field in the reply.
async fn answer(system: &System, asked: &ReviewGit) -> Result<(&'static str, Value), String> {
    let read = |args: &[&str]| system.git(GitCommand::read(args));
    Ok(match asked.op.as_str() {
        "tree" => {
            let list = read(&["ls-tree", "-r", "--name-only", "-z", asked.revision("hash")?]).await.first_line()?;
            ("paths", list.split_terminator('\0').collect())
        }
        "range" => {
            let range = format!("{}..{}", asked.revision("base")?, asked.revision("head")?);
            let list = read(&["rev-list", "--max-count=5000", &range, "--"]).await.first_line()?;
            ("hashes", list.lines().collect())
        }
        "resolve" => {
            let commit = format!("{}^{{commit}}", asked.revision("ref")?);
            ("hash", hash(&read(&["rev-parse", "--verify", "--quiet", &commit]).await.text_or_empty()))
        }
        "mergeBase" => {
            let base = read(&["merge-base", asked.revision("a")?, asked.revision("b")?]).await;
            ("hash", hash(&base.text_or_empty()))
        }
        "isAncestor" => {
            let (ancestor, descendant) = (asked.revision("ancestor")?, asked.revision("descendant")?);
            let output = read(&["merge-base", "--is-ancestor", ancestor, descendant]).await;
            ("result", json!(output.text().is_ok()))
        }
        "files" => {
            let changes = compare_revisions(system, asked.revision("base")?, asked.revision("head")?).await?;
            ("fileChanges", json!(changes))
        }
        "show" => {
            let path = asked.about.get("path").and_then(Value::as_str).filter(|path| is_repo_path(path));
            let object = format!("{}:{}", asked.revision("hash")?, path.ok_or(INVALID)?);
            // A missing file is how one that the review adds or deletes reads
            // on the side without it. A binary file is not shown.
            let text = read(&["show", &object]).await.text().ok();
            ("content", json!(text.filter(|text| !text.contains('\0'))))
        }
        "author" => ("name", json!(read(&["config", "user.name"]).await.text_or_empty().trim())),
        "heads" => {
            let list = read(&["for-each-ref", "--format=%(objectname) %(refname:short)", "refs/heads"]).await.first_line()?;
            let heads = list.lines().filter_map(|line| line.split_once(' '));
            ("heads", Value::Object(heads.map(|(hash, name)| (name.to_string(), json!(hash))).collect()))
        }
        other => return Err(format!("Unknown review Git operation '{other}'.")),
    })
}

fn hash(output: &str) -> Value {
    let hash = output.trim();
    if hash.is_empty() { Value::Null } else { json!(hash) }
}

/// A branch, tag or hash Git may be given as one argument: never an option,
/// no whitespace, no range or revision syntax.
fn is_ref_like(value: &str) -> bool {
    (1..=255).contains(&value.len())
        && !value.starts_with('-')
        && !value.contains("..")
        && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"/-_.+".contains(&b))
}

/// A path inside the repository, for `git show <revision>:<path>`.
fn is_repo_path(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains(['\n', ':'])
        && path.split(['/', '\\']).all(|segment| segment != "..")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;

    fn review(mut message: Value, git: &[(&str, &str)]) -> (Value, usize) {
        message["command"] = json!("reviewGit");
        let (reply, commands) = ask(message, Default::default(), git, &[]);
        (reply, commands.len())
    }

    #[test]
    fn git_never_sees_an_unsafe_name() {
        for message in [
            json!({ "op": "range", "base": "--output=x", "head": "main" }),
            json!({ "op": "range", "base": "a..b", "head": "main" }),
            json!({ "op": "files", "base": "main", "head": "a b" }),
            json!({ "op": "show", "hash": "main", "path": "../x" }),
            json!({ "op": "show", "hash": "main", "path": "a:b" }),
            json!({ "op": "tree" }),
        ] {
            let (reply, commands) = review(message, &[]);
            assert_eq!((&reply["error"], commands), (&json!(INVALID), 0), "{reply}");
        }
    }

    #[test]
    fn what_is_not_there_is_an_answer_and_not_an_error() {
        let (reply, _) = review(json!({ "op": "resolve", "ref": "gone", "requestId": 7 }), &[]);
        assert_eq!(reply, json!({ "command": "reviewGit", "requestId": 7, "op": "resolve", "hash": null, "error": null }));
        let (reply, _) = review(json!({ "op": "show", "hash": "main", "path": "image" }), &[("show main:image", "a\0b")]);
        assert_eq!((&reply["content"], &reply["error"]), (&Value::Null, &Value::Null));
        let (reply, _) = review(json!({ "op": "tree", "hash": "main" }), &[]);
        assert!(reply["error"].as_str().unwrap().starts_with("fatal: ls-tree"));
    }
}
