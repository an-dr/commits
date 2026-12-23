//! The commits the graph shows.

use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};

use super::Context;
use crate::system::{GitCommand, System};

/// The row of what is not committed yet.
pub const UNCOMMITTED: &str = "*";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadCommits {
    #[serde(default)]
    branch_name: String,
    /// Every selected branch; `branch_name` alone is the form for one.
    branches: Option<Vec<String>>,
    #[serde(deserialize_with = "at_least_one")]
    max_commits: usize,
    show_remote_branches: bool,
    #[serde(default)]
    hard: bool,
}

/// A number the user may have written by hand, so it can be negative or have a fraction.
fn at_least_one<'de, D: Deserializer<'de>>(value: D) -> Result<usize, D::Error> {
    Ok((f64::deserialize(value)? as usize).max(1))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Commit<'a> {
    hash: &'a str,
    parent_hashes: Vec<&'a str>,
    author: &'a str,
    email: &'a str,
    date: i64,
    message: &'a str,
    refs: Vec<Ref<'a>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
struct Ref<'a> {
    hash: &'a str,
    name: &'a str,
    #[serde(rename = "type")]
    kind: &'static str,
}

/// The newest commits of the selected branches, or of every branch and tag.
pub async fn load_commits(system: System, asked: LoadCommits, context: Context) -> Value {
    let max_commits = asked.max_commits;
    let log = system.git(log_command(&asked, max_commits, context.date_type.format()));
    let refs = system.git(refs_command(asked.show_remote_branches));
    let status = context
        .show_uncommitted_changes
        .then(|| system.git(GitCommand::read(&["status", "--porcelain=v1", "--untracked-files=all"])));

    let refs = refs.await.text_or_empty();
    let (head, refs) = parse_refs(&refs);
    let log = match log.await.text() {
        // A repository without a commit has no branch to list, which is no failure.
        Err(error) if !refs.is_empty() => {
            return json!({ "commits": [], "head": head, "moreCommitsAvailable": false, "hard": asked.hard, "error": error });
        }
        log => log.unwrap_or_default(),
    };
    let mut commits = parse_log(&log);
    let more = commits.len() > max_commits;
    commits.truncate(max_commits);
    attach_refs(&mut commits, refs);

    let changed = match status {
        Some(status) => status.await.text_or_empty().lines().count(),
        None => 0,
    };
    let message = format!("Uncommitted Changes ({changed})");
    // The row belongs above the checked-out commit, so it needs that one here.
    if let Some(head) = head.filter(|head| changed > 0 && commits.iter().any(|commit| commit.hash == *head)) {
        let row = Commit {
            hash: UNCOMMITTED,
            parent_hashes: vec![head],
            author: UNCOMMITTED,
            email: "",
            date: context.now,
            message: &message,
            refs: Vec::new(),
        };
        commits.insert(0, row);
    }
    json!({ "commits": commits, "head": head, "moreCommitsAvailable": more, "hard": asked.hard })
}

fn log_command(asked: &LoadCommits, max_commits: usize, date: &str) -> GitCommand {
    // One more than asked for tells whether there are more.
    let count = format!("--max-count={}", max_commits.saturating_add(1));
    let format = format!("--format=%H%x00%P%x00%an%x00%ae%x00{date}%x00%s");
    let mut args = vec!["log", "-z", &count, &format, "--date-order", "--no-show-signature"];
    let one = std::slice::from_ref(&asked.branch_name);
    let selected = asked.branches.as_deref().unwrap_or(one);
    let selected: Vec<&str> = selected.iter().map(String::as_str).filter(|branch| !branch.is_empty()).collect();
    if selected.is_empty() {
        args.extend(["--branches", "--tags"]);
        if asked.show_remote_branches {
            args.push("--remotes");
        }
    } else {
        // A name like an option is left out, so a branch can never be one.
        args.extend(selected.iter().filter(|branch| !branch.starts_with('-')));
    }
    // No branch is a path, and a branch that is gone is not one either.
    args.push("--");
    GitCommand::read(&args).reusable()
}

fn refs_command(show_remote_branches: bool) -> GitCommand {
    let kinds: &[&str] = if show_remote_branches { &[] } else { &["--heads", "--tags"] };
    GitCommand::read(&[&["show-ref"], kinds, &["-d", "--head"]].concat()).reusable()
}

/// Every field ends with a zero byte, the one byte that no commit can hold: with
/// another separator, a commit that contains it would be missing from the graph.
fn parse_log(log: &str) -> Vec<Commit<'_>> {
    let fields: Vec<&str> = log.split('\0').collect();
    fields
        .chunks_exact(6)
        .map(|fields| {
            let &[hash, parents, author, email, date, message] = fields else { unreachable!("a chunk of six") };
            let parent_hashes = parents.split_whitespace().collect();
            Commit { hash, parent_hashes, author, email, date: date.parse().unwrap_or(0), message, refs: Vec::new() }
        })
        .collect()
}

/// Reads `git show-ref -d --head`: the checked-out commit, and what each name points at.
fn parse_refs(listing: &str) -> (Option<&str>, Vec<Ref<'_>>) {
    const KINDS: [(&str, &str); 3] = [("refs/heads/", "head"), ("refs/remotes/", "remote"), ("refs/tags/", "tag")];
    let mut head = None;
    let mut refs: Vec<Ref> = Vec::new();
    for (hash, reference) in listing.lines().filter_map(|line| line.split_once(' ')) {
        if reference == "HEAD" {
            head = Some(hash);
            continue;
        }
        let kind = KINDS.iter().find_map(|(prefix, kind)| Some((reference.strip_prefix(prefix)?, *kind)));
        let Some((name, kind)) = kind else { continue };
        // An annotated tag has a second line, right after its own, with its commit.
        if let Some(name) = name.strip_suffix("^{}") {
            refs.pop_if(|tag| tag.name == name && tag.kind == kind);
            refs.push(Ref { hash, name, kind });
        } else {
            refs.push(Ref { hash, name, kind });
        }
    }
    (head, refs)
}

fn attach_refs<'a>(commits: &mut [Commit<'a>], refs: Vec<Ref<'a>>) {
    let named: HashSet<&str> = refs.iter().map(|reference| reference.hash).collect();
    let rows: HashMap<&str, usize> =
        commits.iter().enumerate().filter(|(_, c)| named.contains(c.hash)).map(|(row, c)| (c.hash, row)).collect();
    for reference in refs {
        if let Some(&row) = rows.get(reference.hash) {
            commits[row].refs.push(reference);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;
    use crate::query::DateType;

    const REFS: &str = "show-ref --heads --tags -d --head";
    const STATUS: &str = "status --porcelain=v1 --untracked-files=all";

    fn log(count: usize, date: &str, of: &str) -> String {
        format!("log -z --max-count={count} --format=%H%x00%P%x00%an%x00%ae%x00{date}%x00%s --date-order --no-show-signature {of} --")
    }

    fn message(max_commits: usize, branches: &[&str]) -> Value {
        json!({ "command": "loadCommits", "branchName": "", "branches": branches, "maxCommits": max_commits, "showRemoteBranches": false, "hard": false })
    }

    const TWO: &str = "b\0a\0N\0n@x\x002\0second\0a\0\0N\0n@x\x001\0first\0";

    #[test]
    fn one_commit_more_than_asked_for_tells_that_there_are_more() {
        let (one, two) = (log(2, "%at", "--branches --tags"), log(3, "%ct", "--branches --tags"));
        let git = [(one.as_str(), TWO), (two.as_str(), TWO), (REFS, "b HEAD\nb refs/heads/main\n")];
        let (reply, commands) = ask(message(1, &[]), Default::default(), &git, &[]);
        assert_eq!((reply["commits"].as_array().unwrap().len(), &reply["moreCommitsAvailable"]), (1, &json!(true)));
        assert!(commands.iter().all(|command| command.reusable));

        let context = Context { date_type: DateType::Commit, ..Default::default() };
        let (reply, _) = ask(message(2, &[]), context, &git, &[]);
        assert_eq!((reply["commits"].as_array().unwrap().len(), &reply["moreCommitsAvailable"]), (2, &json!(false)));
        assert_eq!(reply["commits"][1]["parentHashes"], json!([]));
    }

    #[test]
    fn any_number_is_a_limit() {
        for (asked, limit) in [(json!(-1), 1), (json!(0.5), 1), (json!(2.9), 2), (json!(300), 300)] {
            let mut message = message(1, &[]);
            message["maxCommits"] = asked;
            assert_eq!(LoadCommits::deserialize(message).unwrap().max_commits, limit);
        }
    }

    #[test]
    fn a_control_character_does_not_hide_a_commit() {
        let commits = parse_log("a\0\0A\x1fB\0a@b\x001\0one\x1ftwo\x1ethree\0b\0a\0C\0c@d\x002\0\0");
        assert_eq!(commits.iter().map(|c| (c.author, c.message)).collect::<Vec<_>>(), [("A\x1fB", "one\x1ftwo\x1ethree"), ("C", "")]);
        assert!(parse_log("").is_empty());
    }

    #[test]
    fn the_uncommitted_row_stands_above_the_checked_out_commit_only() {
        let all = log(10, "%at", "--branches --tags");
        let ask_with = |refs, status, show| {
            let git = [(all.as_str(), TWO), (REFS, refs), (STATUS, status)];
            let context = Context { now: 9, show_uncommitted_changes: show, ..Default::default() };
            let (reply, commands) = ask(message(9, &[]), context, &git, &[]);
            assert_eq!(commands.iter().any(|command| command.args[0] == "status" && !command.reusable), show);
            reply["commits"][0].clone()
        };
        let row = ask_with("b HEAD\nb refs/heads/main\n", " M f\n?? g\n", true);
        assert_eq!(
            row,
            json!({ "hash": "*", "parentHashes": ["b"], "author": "*", "email": "", "date": 9, "message": "Uncommitted Changes (2)", "refs": [] })
        );
        assert_eq!(ask_with("b HEAD\n", "", true)["hash"], "b");
        assert_eq!(ask_with("b HEAD\n", " M f\n", false)["hash"], "b");
        // Another branch is shown, and the checked-out commit is not on it.
        assert_eq!(ask_with("c HEAD\n", " M f\n", true)["hash"], "b");
    }

    #[test]
    fn a_failed_log_is_an_error_unless_there_is_no_commit_yet() {
        let (reply, _) = ask(message(1, &["gone", "--all", ""]), Default::default(), &[(REFS, "b refs/heads/main\n")], &[]);
        let error = reply["error"].as_str().unwrap();
        assert!(error.contains(" gone --") && !error.contains("--all"), "{error}");
        let (reply, _) = ask(message(1, &["gone"]), Default::default(), &[], &[]);
        assert_eq!((&reply["commits"], reply.get("error")), (&json!([]), None));
    }

    #[test]
    fn an_annotated_tag_points_at_its_commit() {
        let (head, refs) =
            parse_refs("c HEAD\nc refs/heads/v1\nt refs/tags/v1\nc refs/tags/v1^{}\nd refs/tags/v2\ne refs/stash\n");
        let read: Vec<_> = refs.iter().map(|r| (r.hash, r.name, r.kind)).collect();
        assert_eq!((head, read), (Some("c"), vec![("c", "v1", "head"), ("c", "v1", "tag"), ("d", "v2", "tag")]));
    }
}
