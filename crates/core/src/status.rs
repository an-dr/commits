//! The state of a repository in short, as a status bar shows it.

use serde_json::{json, Value};

use crate::system::{GitCommand, System};

/// The branch, the commit, how far it is from its upstream, and how many changes
/// there are: `deleted`, and `modified` for every other kind. A file changed on
/// both sides of the index counts twice. Nothing when Git cannot read the repository.
pub async fn repository_status(system: System) -> Value {
    let args = ["status", "--porcelain=v2", "--branch", "--untracked-files=all", "-z"];
    system.git(GitCommand::read(&args)).await.text().map_or(Value::Null, |output| summarize(&output))
}

fn summarize(output: &str) -> Value {
    let (mut branch, mut commit, mut sync) = (None, None, None);
    let (mut modified, mut deleted) = (0, 0);
    let mut records = output.split_terminator('\0');
    while let Some(record) = records.next() {
        let (kind, rest) = record.split_once(' ').unwrap_or_default();
        match kind {
            "#" => match rest.split_once(' ').unwrap_or_default() {
                ("branch.oid", hash) => commit = Some(hash).filter(|hash| *hash != "(initial)"),
                ("branch.head", name) => branch = Some(name).filter(|name| *name != "(detached)"),
                ("branch.ab", counts) => sync = read_sync(counts),
                _ => {}
            },
            // The two sides of the index count each for itself.
            "1" | "2" => {
                for side in rest.chars().take(2).filter(|side| *side != '.') {
                    *(if side == 'D' { &mut deleted } else { &mut modified }) += 1;
                }
                if kind == "2" {
                    // The path before the rename.
                    records.next();
                }
            }
            "u" | "?" => modified += 1,
            _ => {}
        }
    }
    json!({
        "branchName": branch,
        "headHash": commit,
        "sync": sync,
        "counts": { "modified": modified, "deleted": deleted },
    })
}

/// Reads `+<ahead> -<behind>`.
fn read_sync(counts: &str) -> Option<Value> {
    let (ahead, behind) = counts.split_once(' ')?;
    let ahead: u32 = ahead.strip_prefix('+')?.parse().ok()?;
    let behind: u32 = behind.strip_prefix('-')?.parse().ok()?;
    Some(json!({ "ahead": ahead, "behind": behind }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_branch_and_counts_each_change() {
        let output = [
            "# branch.oid 4b825dc642cb6eb9a060e54bf8d69288fbee4904",
            "# branch.head topic/one",
            "# branch.upstream origin/topic/one",
            "# branch.ab +2 -13",
            "1 A. N... 000000 100644 100644 0 1 staged.txt",
            "1 MD N... 100644 100644 000000 1 2 both.txt",
            "2 R. N... 100644 100644 100644 1 1 R100 new.txt",
            "1 D. an old name that looks like a record",
            "u UU N... 100644 100644 100644 100644 1 2 3 conflict.txt",
            "? untracked file.txt",
        ];
        assert_eq!(
            summarize(&(output.join("\0") + "\0")),
            json!({
                "branchName": "topic/one",
                "headHash": "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
                "sync": { "ahead": 2, "behind": 13 },
                "counts": { "modified": 5, "deleted": 1 },
            })
        );
    }

    #[test]
    fn what_a_repository_does_not_have_is_null() {
        let status = summarize("# branch.oid (initial)\0# branch.head main\0");
        assert_eq!((&status["branchName"], &status["headHash"]), (&json!("main"), &Value::Null));
        assert_eq!(status["sync"], Value::Null);
        assert_eq!(summarize("# branch.oid ab12\0# branch.head (detached)\0")["branchName"], Value::Null);
    }
}
