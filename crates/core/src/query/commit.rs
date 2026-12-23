//! One commit, and the comparison of two.

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::changes::{count_changes, parse_file_changes, FileChange};
use super::{is_hash, DateType};
use crate::git_parsers::parse_numstat_counts;
use crate::system::{GitCommand, System};

/// A partial clone downloads the files it needs to count their lines.
const DOWNLOAD_TIMEOUT_MS: u32 = 300_000;
/// The files a commit changes. A merge is compared with its first parent only:
/// with `-m`, one that changes nothing there would show its second parent.
const COMMIT_FILES: [&str; 7] =
    ["diff-tree", "--no-commit-id", "-r", "-z", "--diff-merges=first-parent", "--root", "--find-renames"];
const COMPARED_FILES: [&str; 5] = ["diff", "--no-color", "--no-ext-diff", "-z", "--find-renames"];

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    commit_hash: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub from_hash: String,
    pub to_hash: String,
}

/// A commit and the files it changes, without counting their lines: that can
/// take far longer, and [`file_stats`] does it.
pub async fn details(system: System, asked: Commit, date: DateType) -> Value {
    json!({ "commitDetails": read_details(&system, &asked.commit_hash, date).await })
}

async fn read_details(system: &System, hash: &str, date: DateType) -> Option<Value> {
    if !is_hash(hash) {
        return None;
    }
    let format = format!("--format=%H%x00%P%x00%an%x00%ae%x00{}%x00%cn%x00%B", date.format());
    let commit = system.git(GitCommand::read(&["show", "--quiet", "--no-color", "--no-show-signature", &format, hash]));
    let files = system.git(GitCommand::read(&[&COMMIT_FILES[..], &["--name-status", hash]].concat()));
    let commit = commit.await.text().ok()?;
    let files = files.await.text().ok()?;

    let fields: Vec<&str> = commit.splitn(7, '\0').collect();
    let &[hash, parents, author, email, date, committer, body] = fields.as_slice() else {
        return None;
    };
    Some(json!({
        "hash": hash,
        "parents": parents.split_whitespace().collect::<Vec<_>>(),
        "author": author,
        "email": email,
        "date": date.parse::<i64>().ok()?,
        "committer": committer,
        "body": body.replace("\r\n", "\n").trim_end(),
        "fileChanges": parse_file_changes(&files),
    }))
}

/// How many lines a commit adds and deletes in each of its files.
pub async fn file_stats(system: System, asked: Commit) -> Value {
    let hash = &asked.commit_hash;
    let mut stats = Value::Null;
    if is_hash(hash) {
        let count = GitCommand::read(&[&COMMIT_FILES[..], &["--numstat", hash]].concat());
        if let Ok(listing) = system.git(count.within(DOWNLOAD_TIMEOUT_MS)).await.text() {
            let counts = parse_numstat_counts(&listing);
            let counts = counts.into_iter().map(|(path, c)| (path, json!([c.additions, c.deletions])));
            stats = Value::Object(counts.collect::<Map<_, _>>());
        }
    }
    json!({ "commitHash": hash, "stats": stats })
}

/// The files that differ between two commits, with their line counts.
pub async fn comparison(system: &System, asked: &Comparison) -> Value {
    match compare(system, &asked.from_hash, &asked.to_hash).await {
        Ok(changes) => json!({ "fileChanges": changes, "error": null }),
        Err(error) => json!({ "fileChanges": [], "error": error }),
    }
}

async fn compare(system: &System, from: &str, to: &str) -> Result<Vec<FileChange>, String> {
    if !is_hash(from) || !is_hash(to) {
        return Err("Only two commits can be compared.".to_string());
    }
    compare_revisions(system, from, to).await
}

/// `from` and `to` must be safe to give to Git as arguments.
pub async fn compare_revisions(system: &System, from: &str, to: &str) -> Result<Vec<FileChange>, String> {
    let list = |kind: &str| {
        system.git(GitCommand::read(&[&COMPARED_FILES[..], &[kind, from, to, "--"]].concat()).within(DOWNLOAD_TIMEOUT_MS))
    };
    let (names, counts) = (list("--name-status"), list("--numstat"));
    let mut changes = parse_file_changes(&names.await.first_line()?);
    count_changes(&mut changes, &parse_numstat_counts(&counts.await.text_or_empty()));
    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;
    use crate::query::Context;

    #[test]
    fn a_commit_has_the_date_the_user_chose_and_its_whole_message() {
        let show = |date| format!("show --quiet --no-color --no-show-signature --format=%H%x00%P%x00%an%x00%ae%x00{date}%x00%cn%x00%B abcd");
        let git = [
            (show("%at"), "abcd\0\0A\x1fB\0a@b\x001\0C\0Title\r\n\r\nBody\x1f\n\n"),
            (show("%ct"), "abcd\0p1 p2\0A\0a@b\x002\0C\0Title\n"),
            ([COMMIT_FILES.join(" ").as_str(), "--name-status abcd"].join(" "), "A\0f\0"),
        ];
        let git: Vec<_> = git.iter().map(|(args, output)| (args.as_str(), *output)).collect();
        let read = |date_type| {
            let context = Context { date_type, ..Default::default() };
            ask(json!({ "command": "commitDetails", "commitHash": "abcd" }), context, &git, &[]).0["commitDetails"].clone()
        };
        let authored = read(DateType::Author);
        assert_eq!((&authored["date"], &authored["parents"]), (&json!(1), &json!([])));
        assert_eq!((&authored["author"], &authored["body"]), (&json!("A\x1fB"), &json!("Title\n\nBody\x1f")));
        let committed = read(DateType::Commit);
        assert_eq!((&committed["date"], &committed["parents"]), (&json!(2), &json!(["p1", "p2"])));
        assert_eq!(committed["fileChanges"], json!([{ "oldFilePath": "f", "newFilePath": "f", "type": "A" }]));
    }

    #[test]
    fn git_never_sees_what_is_not_a_hash() {
        for message in [
            json!({ "command": "commitDetails", "commitHash": "--all" }),
            json!({ "command": "commitFileStats", "commitHash": "--all" }),
            json!({ "command": "commitComparison", "fromHash": "*", "toHash": "abcd" }),
        ] {
            let (_, commands) = ask(message, Default::default(), &[], &[]);
            assert_eq!(commands, []);
        }
    }

    #[test]
    fn a_failed_comparison_says_why_in_one_line() {
        let message = json!({ "command": "commitComparison", "fromHash": "abcd", "toHash": "ef01" });
        let (reply, _) = ask(message, Default::default(), &[], &[]);
        assert!(reply["error"].as_str().unwrap().starts_with("fatal: diff"), "{reply}");
        assert!(!reply["error"].as_str().unwrap().contains('\n'));
    }
}
