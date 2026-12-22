//! Branches, remotes, and tags.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::git_parsers::{parse_remotes, parse_upstreams};
use crate::system::{GitCommand, System};

/// The network can be slow, and nothing waits for this.
const REMOTE_TIMEOUT_MS: u32 = 60_000;
const DEFAULT_REMOTE: [&str; 3] = ["config", "--get", "remote.pushDefault"];
const REMOTES: [&str; 2] = ["remote", "--verbose"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadBranches {
    show_remote_branches: bool,
    #[serde(default)]
    hard: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RemoteTags {
    repo: String,
}

/// The branches, the checked-out one first, and what the branch panel shows beside them.
pub async fn load_branches(system: System, asked: LoadBranches) -> Value {
    let read = |args: &[&str]| system.git(GitCommand::read(args));
    let mut list = vec!["for-each-ref", "--format=%(refname)", "refs/heads"];
    if asked.show_remote_branches {
        list.push("refs/remotes");
    }
    let list = read(&list);
    let head = read(&["symbolic-ref", "--quiet", "--short", "HEAD"]);
    let upstreams = read(&["for-each-ref", "--format=%(refname:short)%1f%(upstream:short)", "refs/heads"]);
    let remotes = read(&REMOTES);
    let default_remote = read(&DEFAULT_REMOTE);
    let tags = read(&["for-each-ref", "--format=%(refname:short)", "refs/tags"]);
    let ahead_behind = read(&["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]);

    let Ok(list) = list.await.text() else {
        let is_repo = read(&["rev-parse", "--git-dir"]).await.text().is_ok();
        return json!({ "branches": [], "head": null, "hard": asked.hard, "isRepo": is_repo });
    };
    // Everything below is optional: a failed read leaves its field empty.
    let head = one_line(&head.await.text_or_empty());
    let mut branches: Vec<String> = list.lines().filter_map(branch_name).collect();
    if let Some(head) = &head {
        branches.retain(|branch| branch != head);
        branches.insert(0, head.clone());
    }
    let tags = tags.await.text_or_empty();
    json!({
        "branches": branches,
        "head": head,
        "hard": asked.hard,
        "isRepo": true,
        "upstreams": parse_upstreams(&upstreams.await.text_or_empty()),
        "remotes": parse_remotes(&remotes.await.text_or_empty()),
        "defaultRemote": one_line(&default_remote.await.text_or_empty()),
        "tags": tags.lines().collect::<Vec<_>>(),
        "aheadBehind": parse_ahead_behind(&ahead_behind.await.text_or_empty()),
    })
}

/// The tags on the remote that new tags are pushed to, each with that remote's
/// name; `null` when there is no remote or it does not answer.
pub async fn remote_tags(system: System, asked: RemoteTags) -> Value {
    json!({ "repo": asked.repo, "tags": read_remote_tags(&system).await })
}

async fn read_remote_tags(system: &System) -> Option<BTreeMap<String, String>> {
    let remotes = system.git(GitCommand::read(&REMOTES));
    let default = system.git(GitCommand::read(&DEFAULT_REMOTE));
    let remotes = parse_remotes(&remotes.await.text_or_empty());
    let default = one_line(&default.await.text_or_empty());
    let first = remotes.keys().next()?.as_str();
    let remote = [default.as_deref().unwrap_or(""), "origin", first]
        .into_iter()
        .find(|name| remotes.contains_key(*name))?;

    let list = GitCommand::read(&["ls-remote", "--tags", "--refs", remote]).within(REMOTE_TIMEOUT_MS);
    let list = system.git(list).await.text().ok()?;
    let tags = list.lines().filter_map(|line| Some(line.split_once("\trefs/tags/")?.1));
    Some(tags.map(|tag| (tag.to_string(), remote.to_string())).collect())
}

/// `main` or `remotes/origin/main`. A remote's `HEAD` is no branch of its own.
fn branch_name(reference: &str) -> Option<String> {
    if let Some(name) = reference.strip_prefix("refs/heads/") {
        return Some(name.to_string());
    }
    let name = reference.strip_prefix("refs/remotes/")?;
    (!name.ends_with("/HEAD")).then(|| format!("remotes/{name}"))
}

fn one_line(text: &str) -> Option<String> {
    let line = text.trim();
    (!line.is_empty()).then(|| line.to_string())
}

fn parse_ahead_behind(text: &str) -> Option<Value> {
    let (ahead, behind) = text.trim().split_once('\t')?;
    let (ahead, behind): (u64, u64) = (ahead.parse().ok()?, behind.parse().ok()?);
    Some(json!({ "ahead": ahead, "behind": behind }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;

    const LIST: &str = "for-each-ref --format=%(refname) refs/heads";
    const HEAD: &str = "symbolic-ref --quiet --short HEAD";

    fn branches(git: &[(&str, &str)]) -> Value {
        ask(json!({ "command": "loadBranches", "showRemoteBranches": false, "hard": true }), Default::default(), git, &[]).0
    }

    #[test]
    fn the_checked_out_branch_comes_first() {
        let reply = branches(&[(LIST, "refs/heads/a\nrefs/heads/fix/HEAD\nrefs/heads/main\n"), (HEAD, "main\n")]);
        assert_eq!(reply["branches"], json!(["main", "a", "fix/HEAD"]));
        assert_eq!((&reply["head"], &reply["hard"], &reply["aheadBehind"]), (&json!("main"), &json!(true), &Value::Null));
        // Nothing is checked out.
        assert_eq!(branches(&[(LIST, "refs/heads/a\n")])["head"], Value::Null);
    }

    #[test]
    fn a_failed_list_does_not_mean_there_is_no_repository() {
        assert_eq!(branches(&[])["isRepo"], false);
        assert_eq!(branches(&[("rev-parse --git-dir", ".git\n")])["isRepo"], true);
    }

    #[test]
    fn a_remote_head_is_not_a_branch() {
        assert_eq!(branch_name("refs/remotes/origin/HEAD"), None);
        assert_eq!(branch_name("refs/remotes/origin/main").as_deref(), Some("remotes/origin/main"));
    }

    fn tags_of(remotes: &str, default: &str) -> Value {
        let git = [
            ("remote --verbose", remotes),
            ("config --get remote.pushDefault", default),
            ("ls-remote --tags --refs fork", "1\trefs/tags/v1\n"),
            ("ls-remote --tags --refs origin", "1\trefs/tags/v2\r\n"),
        ];
        ask(json!({ "command": "remoteTags", "repo": "/r" }), Default::default(), &git, &[]).0["tags"].clone()
    }

    #[test]
    fn tags_come_from_the_default_push_remote_then_origin_then_the_first() {
        let both = "fork\tf (fetch)\norigin\to (fetch)\n";
        assert_eq!(tags_of(both, "fork\n"), json!({ "v1": "fork" }));
        assert_eq!(tags_of(both, ""), json!({ "v2": "origin" }));
        assert_eq!(tags_of(both, "removed\n"), json!({ "v2": "origin" }));
        assert_eq!(tags_of("fork\tf (fetch)\n", ""), json!({ "v1": "fork" }));
        assert_eq!(tags_of("", "fork\n"), Value::Null);
        assert_eq!(tags_of("silent\ts (fetch)\n", ""), Value::Null);
    }
}
