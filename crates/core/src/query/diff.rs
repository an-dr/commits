//! Everything the page needs to show how one file changed: Git's diff, and both
//! sides of the file, for the unchanged lines the diff leaves out.

use serde::Deserialize;
use serde_json::{json, Value};

use super::history::UNCOMMITTED;
use super::is_hash;
use crate::system::{GitCommand, System};

/// Git's name for a folder without files: what the first commit is compared with.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// Largest file of the working tree the page is served. A view of a larger one
/// would be unusable, and its text reaches the page as one string.
const MAX_FILE_BYTES: u32 = 4 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FullDiff {
    from_hash: String,
    to_hash: String,
    old_file_path: String,
    new_file_path: String,
    #[serde(rename = "type")]
    kind: String,
    /// The side of the index an uncommitted file was picked on; without one,
    /// everything since the checked-out commit.
    staged: Option<bool>,
}

/// One side of the change.
#[derive(Default)]
struct Side {
    exists: bool,
    /// Nothing for a binary file, which the page cannot show.
    text: Option<String>,
}

impl Side {
    fn new(read: Option<String>) -> Self {
        // Git too calls a file binary when it has a zero byte.
        Self { exists: read.is_some(), text: read.filter(|text| !text.contains('\0')) }
    }

    fn is_binary(&self) -> bool {
        self.exists && self.text.is_none()
    }
}

/// Where the sides are, and what `git diff` compares.
struct Compared {
    /// What `git show` calls the old side.
    old: String,
    /// The same for the new one; nothing for the file on disk.
    new: Option<String>,
    diff: Vec<String>,
}

pub async fn full_diff(system: System, asked: FullDiff) -> Value {
    let compared = if asked.to_hash == UNCOMMITTED {
        in_working_tree(&asked)
    } else if is_hash(&asked.from_hash) && is_hash(&asked.to_hash) {
        let base = diff_base(&system, &asked.from_hash, &asked.to_hash).await;
        in_commits(&asked, &base)
    } else {
        return no_diff();
    };

    let flags = ["--literal-pathspecs", "diff", "--no-color", "--no-ext-diff", "--find-renames"];
    let args = compared.diff.iter().map(String::as_str);
    let diff = system.git(GitCommand::read(&flags.into_iter().chain(args).collect::<Vec<_>>()));
    let show = |object: &str| system.git(GitCommand::read(&["show", "--no-color", "--no-ext-diff", object]));
    let old = (!matches!(asked.kind.as_str(), "A" | "U")).then(|| show(&compared.old));
    let new = (asked.kind != "D").then(|| match &compared.new {
        Some(object) => (Some(show(object)), None),
        None => (None, Some(system.read_file(asked.new_file_path.clone(), Some(MAX_FILE_BYTES)))),
    });

    // A side that is not there is how an added or deleted file reads.
    let old = match old {
        Some(output) => Side::new(output.await.text().ok()),
        None => Side::default(),
    };
    let new = match new {
        Some((Some(output), _)) => Side::new(output.await.text().ok()),
        Some((_, Some(file))) => Side::new(file.await),
        _ => Side::default(),
    };
    let mut diff = diff.await.text().ok();
    // Git has no diff of a file it does not know.
    if let (false, Some(text), "") = (old.exists, &new.text, diff.as_deref().unwrap_or_default()) {
        diff = Some(addition_diff(&asked.new_file_path, text));
    }
    reply(diff, &old, &new)
}

/// The reply when there is nothing to compare.
pub fn no_diff() -> Value {
    reply(None, &Side::default(), &Side::default())
}

fn reply(diff: Option<String>, old: &Side, new: &Side) -> Value {
    json!({
        "diff": diff,
        "oldContent": old.text,
        "newContent": new.text,
        "oldExists": old.exists,
        "newExists": new.exists,
        "binary": old.is_binary() || new.is_binary(),
    })
}

fn in_commits(asked: &FullDiff, base: &str) -> Compared {
    let mut diff = vec![base.to_string(), asked.to_hash.clone(), "--".to_string()];
    if asked.old_file_path != asked.new_file_path {
        diff.push(asked.old_file_path.clone());
    }
    diff.push(asked.new_file_path.clone());
    Compared {
        old: format!("{base}:{}", asked.old_file_path),
        new: Some(format!("{}:{}", asked.to_hash, asked.new_file_path)),
        diff,
    }
}

fn in_working_tree(asked: &FullDiff) -> Compared {
    // Without a revision, the object is the one in the index.
    let old = format!("{}:{}", if asked.staged == Some(false) { "" } else { "HEAD" }, asked.old_file_path);
    let staged = asked.staged == Some(true);
    let renamed = asked.kind == "R" && asked.old_file_path != asked.new_file_path;
    let mut diff = Vec::new();
    if staged {
        diff.push("--cached".to_string());
    } else if renamed {
        // The new side may be untracked, which a plain diff leaves out; naming
        // the old object compares the two files themselves.
        diff.push(old.clone());
    } else if asked.staged.is_none() {
        diff.push("HEAD".to_string());
    }
    diff.push("--".to_string());
    if staged && renamed {
        diff.push(asked.old_file_path.clone());
    }
    diff.push(asked.new_file_path.clone());
    Compared { old, new: staged.then(|| format!(":{}", asked.new_file_path)), diff }
}

/// What a change is compared with: the first commit of two, or the first parent
/// of one. Both must be hashes.
pub async fn diff_base(system: &System, from: &str, to: &str) -> String {
    if from != to {
        return from.to_string();
    }
    let line = system.git(GitCommand::read(&["rev-list", "--parents", "-n", "1", from])).await.text_or_empty();
    line.split_whitespace().nth(1).unwrap_or(EMPTY_TREE).to_string()
}

/// The diff of a file in which every line is new.
fn addition_diff(path: &str, text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    // Windows line endings are no part of the lines.
    let lines: Vec<&str> = text.lines().collect();
    let mut diff = format!(
        "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
        lines.len()
    );
    for line in lines {
        diff.extend(["+", line, "\n"]);
    }
    if !text.ends_with('\n') {
        diff.push_str("\\ No newline at end of file\n");
    }
    diff
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;

    fn message(hash: &str, kind: &str, old: &str, new: &str, staged: Option<bool>) -> Value {
        json!({ "command": "fullDiffContent", "fromHash": hash, "toHash": hash, "oldFilePath": old, "newFilePath": new, "type": kind, "staged": staged })
    }

    const DIFF: &str = "--literal-pathspecs diff --no-color --no-ext-diff --find-renames";

    /// What `git diff` is given for an uncommitted file.
    fn compared(kind: &str, old: &str, staged: Option<bool>) -> String {
        let (_, commands) = ask(message("*", kind, old, "new", staged), Default::default(), &[], &[]);
        let args = commands[0].args.join(" ");
        args.strip_prefix(DIFF).unwrap().trim().to_string()
    }

    #[test]
    fn each_side_of_the_index_is_compared_with_its_neighbour() {
        assert_eq!(compared("M", "new", Some(true)), "--cached -- new");
        assert_eq!(compared("M", "new", Some(false)), "-- new");
        assert_eq!(compared("M", "new", None), "HEAD -- new");
        assert_eq!(compared("R", "old", Some(true)), "--cached -- old new");
        assert_eq!(compared("R", "old", Some(false)), ":old -- new");
        assert_eq!(compared("R", "old", None), "HEAD:old -- new");
    }

    #[test]
    fn the_first_commit_is_compared_with_nothing() {
        let diff = format!("{DIFF} {EMPTY_TREE} abcd -- f");
        let git = [("rev-list --parents -n 1 abcd", "abcd\n"), (diff.as_str(), "the diff"), ("show --no-color --no-ext-diff abcd:f", "x\n")];
        let (reply, _) = ask(message("abcd", "A", "f", "f", None), Default::default(), &git, &[]);
        assert_eq!((&reply["diff"], &reply["newContent"], &reply["oldExists"]), (&json!("the diff"), &json!("x\n"), &json!(false)));
    }

    #[test]
    fn a_binary_file_exists_but_is_never_sent() {
        let git = [("show --no-color --no-ext-diff :f", "text"), (&format!("{DIFF} -- f"), "Binary files differ\n")];
        let (reply, _) = ask(message("*", "M", "f", "f", Some(false)), Default::default(), &git, &[("f", "a\0b")]);
        assert_eq!((&reply["binary"], &reply["newExists"], &reply["newContent"]), (&json!(true), &json!(true), &Value::Null));
        let (reply, _) = ask(message("*", "U", "f", "f", Some(false)), Default::default(), &[], &[("f", "a\0b")]);
        assert_eq!((&reply["binary"], &reply["diff"]), (&json!(true), &Value::Null));
    }

    #[test]
    fn a_new_file_is_a_diff_of_added_lines_without_carriage_returns() {
        let (reply, _) = ask(message("*", "U", "f", "f", Some(false)), Default::default(), &[], &[("f", "a\r\n\r\nb")]);
        let diff = "diff --git a/f b/f\nnew file mode 100644\n--- /dev/null\n+++ b/f\n@@ -0,0 +1,3 @@\n+a\n+\n+b\n\\ No newline at end of file\n";
        assert_eq!((&reply["diff"], &reply["newContent"]), (&json!(diff), &json!("a\r\n\r\nb")));
        assert_eq!(addition_diff("f", ""), "");
    }

    #[test]
    fn git_never_sees_what_is_not_a_hash() {
        let (reply, commands) = ask(message("--output=x", "M", "f", "f", None), Default::default(), &[], &[]);
        assert_eq!((&reply["diff"], commands), (&Value::Null, vec![]));
    }
}
