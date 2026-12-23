//! Who wrote each line of a file.

use std::collections::HashMap;

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{json, Value};

use crate::system::{GitCommand, System};

/// A long file with a long history takes minutes when Git looks for moved
/// lines. The host stops the command when nobody waits for it any more.
const TIMEOUT_MS: u32 = 600_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    /// Relative to the repository.
    path: String,
    ignore_whitespace: bool,
    /// How far Git looks for lines that came from other files, from 0 to 3.
    #[serde(deserialize_with = "level")]
    copy_detection: u8,
}

/// A setting written by hand can hold anything; what is no number looks nowhere.
fn level<'de, D: Deserializer<'de>>(value: D) -> Result<u8, D::Error> {
    Ok((Value::deserialize(value)?.as_f64().unwrap_or(0.0) as u8).min(3))
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Commit {
    hash: String,
    author: String,
    author_email: String,
    author_time: i64,
    summary: String,
    /// False for lines that are only in the working tree.
    committed: bool,
}

/// `commits`, and in `lines` the index of the commit of each line, starting
/// with the first line of the file. Both are empty when Git cannot tell.
pub async fn blame(system: System, asked: Blame) -> Value {
    let mut args = vec!["blame", "--incremental"];
    args.extend(asked.ignore_whitespace.then_some("-w"));
    args.extend((0..asked.copy_detection).map(|_| "-C"));
    args.extend(["--", &asked.path]);
    let output = system.git(GitCommand::read(&args).within(TIMEOUT_MS)).await.text_or_empty();
    let (commits, lines) = parse(&output);
    json!({ "commits": commits, "lines": lines })
}

/// Git describes a commit once, and names only its hash in later groups.
fn parse(output: &str) -> (Vec<Commit>, Vec<Option<usize>>) {
    let mut commits: Vec<Commit> = Vec::new();
    let mut known: HashMap<&str, usize> = HashMap::new();
    let mut lines = Vec::new();
    let mut text = output.lines();
    while let Some(line) = text.next() {
        let Some((hash, first, count)) = read_header(line) else {
            continue;
        };
        let index = *known.entry(hash).or_insert_with(|| {
            let committed = hash.bytes().any(|byte| byte != b'0');
            commits.push(Commit { hash: hash.to_string(), committed, ..Default::default() });
            commits.len() - 1
        });
        let commit = &mut commits[index];
        for line in text.by_ref().take_while(|line| !line.starts_with("filename ")) {
            let (name, value) = line.split_once(' ').unwrap_or((line, ""));
            match name {
                "author" => commit.author = value.to_string(),
                "author-mail" => commit.author_email = value.trim_matches(['<', '>']).to_string(),
                "author-time" => commit.author_time = value.parse().unwrap_or(0),
                "summary" => commit.summary = value.to_string(),
                _ => {}
            }
        }
        let end = first - 1 + count;
        if lines.len() < end {
            lines.resize(end, None);
        }
        lines[first - 1..end].fill(Some(index));
    }
    (commits, lines)
}

/// Reads `<hash> <original line> <line> <count>`, counting lines from 1.
fn read_header(line: &str) -> Option<(&str, usize, usize)> {
    let fields: Vec<&str> = line.split(' ').collect();
    let &[hash, _, first, count] = fields.as_slice() else {
        return None;
    };
    // SHA-1, or SHA-256.
    if !matches!(hash.len(), 40 | 64) || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let first = first.parse().ok().filter(|first| *first > 0)?;
    Some((hash, first, count.parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::system::Request;
    use crate::task::{Step, Task};

    fn group(digit: &str, first: usize, count: usize, about: &str) -> String {
        format!("{} 1 {first} {count}\n{about}filename f.txt\n", digit.repeat(40))
    }

    const ALICE: &str =
        "author Alice B\nauthor-mail <alice@example.com>\nauthor-time 1700000000\nsummary Add a feature\nboundary\n";

    #[test]
    fn a_commit_is_described_once_and_named_later() {
        let output = group("a", 2, 2, ALICE) + &group("b", 1, 1, "author Bob\n") + &group("a", 5, 1, "");
        let (commits, lines) = parse(&output);
        let alice = Commit {
            hash: "a".repeat(40),
            author: "Alice B".into(),
            author_email: "alice@example.com".into(),
            author_time: 1_700_000_000,
            summary: "Add a feature".into(),
            committed: true,
        };
        assert_eq!((&commits[0], commits[1].author.as_str()), (&alice, "Bob"));
        assert_eq!(lines, [Some(1), Some(0), Some(0), None, Some(0)]);
    }

    #[test]
    fn each_option_reaches_git() {
        let arguments = |ignore_whitespace: bool, copy_detection: Value| {
            let asked = json!({ "path": "f.txt", "ignoreWhitespace": ignore_whitespace, "copyDetection": copy_detection });
            let asked = Blame::deserialize(asked).unwrap();
            match Task::new(|system| blame(system, asked)).resume(vec![]) {
                Step::Requests(requests) => match &requests[..] {
                    [(_, Request::Git(command))] => command.args.join(" "),
                    other => panic!("{other:?}"),
                },
                done => panic!("{done:?}"),
            }
        };
        assert_eq!(arguments(false, json!(0)), "blame --incremental -- f.txt");
        assert_eq!(arguments(true, json!(1)), "blame --incremental -w -C -- f.txt");
        assert_eq!(arguments(false, json!(2)), "blame --incremental -C -C -- f.txt");
        for most in [json!(3), json!(9)] {
            assert_eq!(arguments(false, most), "blame --incremental -C -C -C -- f.txt");
        }
        for none in [json!(-1), json!("2"), json!(null)] {
            assert_eq!(arguments(false, none), "blame --incremental -- f.txt");
        }
    }

    #[test]
    fn a_line_of_the_working_tree_has_no_commit() {
        let (commits, _) = parse(&group("0", 1, 1, "author Not Committed Yet\nauthor-time soon\nsummary\n"));
        assert_eq!((commits[0].committed, commits[0].author_time, commits[0].summary.as_str()), (false, 0, ""));
    }

    #[test]
    fn reads_windows_line_ends_and_skips_what_is_no_group() {
        let (commits, lines) = parse(&group("a", 1, 1, ALICE).replace('\n', "\r\n"));
        assert_eq!((commits[0].author.as_str(), lines.len()), ("Alice B", 1));
        for other in ["", "boundary\nnot a header\n", &format!("{} 1 0 1\n", "a".repeat(40))] {
            assert_eq!(parse(other), (vec![], vec![]));
        }
    }
}
