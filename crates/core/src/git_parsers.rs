//! Reads the output of Git commands into the shapes of page messages.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ChangeCounts {
    pub additions: Option<i64>,
    pub deletions: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorkingTreeChange {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub old_path: Option<String>,
    pub status: &'static str,
    pub staged: bool,
    /// Set on a staged rename whose file was edited again: one row stands for
    /// both sides of the index, and its counts add them up.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub edited_since_staged: bool,
    pub additions: Option<i64>,
    pub deletions: Option<i64>,
    pub submodule: Option<serde_json::Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmoduleView {
    pub path: String,
    pub state: &'static str,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthorIdentity {
    pub name: String,
    pub email: String,
    pub name_scope: Option<String>,
    pub email_scope: Option<String>,
}

fn non_empty_lines(value: &str) -> impl Iterator<Item = &str> {
    value.lines().filter(|line| !line.is_empty())
}

/// Line counts of a `--numstat -z` listing, keyed by path.
pub fn parse_numstat_counts(output: &str) -> HashMap<String, ChangeCounts> {
    let fields: Vec<&str> = output.split('\0').collect();
    let mut counts = HashMap::new();
    let mut index = 0;
    while index < fields.len() && !fields[index].is_empty() {
        let parts: Vec<&str> = fields[index].split('\t').collect();
        if parts.len() != 3 {
            break;
        }
        let renamed = parts[2].is_empty();
        let path = if renamed {
            fields.get(index + 2).copied()
        } else {
            Some(parts[2])
        };
        if let Some(path) = path {
            let additions = if parts[0] == "-" {
                None
            } else {
                parts[0].parse::<i64>().ok()
            };
            let deletions = if parts[1] == "-" {
                None
            } else {
                parts[1].parse::<i64>().ok()
            };
            counts.insert(
                path.to_string(),
                ChangeCounts {
                    additions,
                    deletions,
                },
            );
        }
        index += if renamed { 3 } else { 1 };
    }
    counts
}

fn working_tree_status(letter: u8) -> &'static str {
    match letter {
        b'A' => "A",
        b'D' => "D",
        b'R' | b'C' => "R",
        _ => "M",
    }
}

/// Splits a `status --porcelain=v2 -z` listing into working-tree entries.
pub fn parse_working_tree_changes(
    status: &str,
    staged: &HashMap<String, ChangeCounts>,
    unstaged: &HashMap<String, ChangeCounts>,
) -> Vec<GitWorkingTreeChange> {
    let entries: Vec<&str> = status.split('\0').collect();
    let mut changes = Vec::new();
    let mut index = 0;
    while index < entries.len() && !entries[index].is_empty() {
        let entry = entries[index];
        if let Some(path) = entry.strip_prefix("? ") {
            let c = unstaged.get(path).copied().unwrap_or_default();
            changes.push(GitWorkingTreeChange {
                path: path.to_string(),
                old_path: None,
                status: "U",
                staged: false,
                edited_since_staged: false,
                additions: c.additions,
                deletions: c.deletions,
                submodule: None,
            });
            index += 1;
            continue;
        }
        if entry.starts_with("u ") {
            let path = entry.split(' ').skip(10).collect::<Vec<_>>().join(" ");
            if !path.is_empty() {
                let c = unstaged.get(&path).copied().unwrap_or_default();
                changes.push(GitWorkingTreeChange {
                    path,
                    old_path: None,
                    status: "C",
                    staged: false,
                    edited_since_staged: false,
                    additions: c.additions,
                    deletions: c.deletions,
                    submodule: None,
                });
            }
            index += 1;
            continue;
        }
        let first = entry.as_bytes().first().copied();
        if first != Some(b'1') && first != Some(b'2') {
            index += 1;
            continue;
        }
        let renamed = first == Some(b'2');
        let fields: Vec<&str> = entry.split(' ').collect();
        let path_index = if renamed { 9 } else { 8 };
        if fields.len() <= path_index {
            index += 1;
            continue;
        }
        let path = fields[path_index..].join(" ");
        let old_path = if renamed {
            index += 1;
            entries.get(index).map(|s| (*s).to_string())
        } else {
            None
        };
        let xy = fields[1].as_bytes();
        if xy.len() >= 2 {
            let index_status = xy[0];
            let work_tree_status = xy[1];
            if index_status == b'R' && work_tree_status == b'M' {
                let c = staged.get(&path).copied().unwrap_or_default();
                let edits = unstaged.get(&path).copied().unwrap_or_default();
                changes.push(GitWorkingTreeChange {
                    path,
                    old_path,
                    status: "R",
                    staged: true,
                    edited_since_staged: true,
                    additions: c.additions.zip(edits.additions).map(|(a, b)| a + b),
                    deletions: c.deletions.zip(edits.deletions).map(|(a, b)| a + b),
                    submodule: None,
                });
                index += 1;
                continue;
            }
            if index_status != b'.' {
                let c = staged.get(&path).copied().unwrap_or_default();
                changes.push(GitWorkingTreeChange {
                    path: path.clone(),
                    old_path: old_path.clone(),
                    status: working_tree_status(index_status),
                    staged: true,
                    edited_since_staged: false,
                    additions: c.additions,
                    deletions: c.deletions,
                    submodule: None,
                });
            }
            if work_tree_status != b'.' {
                let c = unstaged.get(&path).copied().unwrap_or_default();
                changes.push(GitWorkingTreeChange {
                    path,
                    old_path: old_path.filter(|_| work_tree_status == b'R'),
                    status: working_tree_status(work_tree_status),
                    staged: false,
                    edited_since_staged: false,
                    additions: c.additions,
                    deletions: c.deletions,
                    submodule: None,
                });
            }
        }
        index += 1;
    }
    changes
}

/// Joins renames that are not staged. Git lists one as a deletion and an
/// untracked file; `renames` is a `diff --numstat -z` listing that pairs them,
/// and each pair becomes one unstaged `R` row in the untracked file's place.
pub fn join_unstaged_renames(
    mut changes: Vec<GitWorkingTreeChange>,
    renames: &str,
) -> Vec<GitWorkingTreeChange> {
    let counts = parse_numstat_counts(renames);
    let old_paths = parse_numstat_renames(renames);
    let deleted: HashSet<String> = changes
        .iter()
        .filter(|c| !c.staged && c.status == "D")
        .map(|c| c.path.clone())
        .collect();
    let mut gone = HashSet::new();
    for change in changes.iter_mut().filter(|c| c.status == "U") {
        let Some(old_path) = old_paths.get(&change.path).filter(|p| deleted.contains(*p)) else {
            continue;
        };
        let c = counts.get(&change.path).copied().unwrap_or_default();
        gone.insert(old_path.clone());
        change.old_path = Some(old_path.clone());
        change.status = "R";
        change.additions = c.additions;
        change.deletions = c.deletions;
    }
    changes.retain(|c| c.staged || c.status != "D" || !gone.contains(&c.path));
    changes
}

/// The old path of each rename in a `diff --numstat -z` listing, by new path.
fn parse_numstat_renames(output: &str) -> HashMap<String, String> {
    let fields: Vec<&str> = output.split('\0').collect();
    let mut renames = HashMap::new();
    let mut index = 0;
    while index < fields.len() && !fields[index].is_empty() {
        let renamed = fields[index].split('\t').nth(2) == Some("");
        if renamed {
            if let (Some(old), Some(new)) = (fields.get(index + 1), fields.get(index + 2)) {
                renames.insert((*new).to_string(), (*old).to_string());
            }
        }
        index += if renamed { 3 } else { 1 };
    }
    renames
}

/// Upstream of each local branch that has one, keyed by branch name.
pub fn parse_upstreams(output: &str) -> BTreeMap<String, String> {
    let mut upstreams = BTreeMap::new();
    for line in non_empty_lines(output) {
        if let Some((branch, upstream)) = line.split_once('\u{1f}') {
            if !upstream.is_empty() {
                upstreams.insert(branch.to_string(), upstream.to_string());
            }
        }
    }
    upstreams
}

/// Fetch URL of each remote, keyed by remote name.
pub fn parse_remotes(output: &str) -> BTreeMap<String, String> {
    let mut remotes = BTreeMap::new();
    for line in non_empty_lines(output) {
        let trimmed = line.trim_end();
        let (rest, direction) = if let Some(prefix) = trimmed.strip_suffix(" (fetch)") {
            (prefix, "fetch")
        } else if let Some(prefix) = trimmed.strip_suffix(" (push)") {
            (prefix, "push")
        } else {
            continue;
        };
        let Some((name, url)) = rest.split_once(|c: char| c.is_whitespace()) else {
            continue;
        };
        let url = url.trim_start();
        if name.is_empty() || url.is_empty() {
            continue;
        }
        if direction == "fetch" || !remotes.contains_key(name) {
            remotes.insert(name.to_string(), url.to_string());
        }
    }
    remotes
}

fn submodule_state_for(marker: char) -> &'static str {
    match marker {
        '-' => "uninitialized",
        '+' => "outOfDate",
        'U' => "conflicted",
        _ => "upToDate",
    }
}

fn strip_describe_suffix(path: &str) -> &str {
    let Some(stripped) = path.strip_suffix(')') else {
        return path;
    };
    let Some(open) = stripped.rfind('(') else {
        return path;
    };
    // Ensure there are no nested parentheses in the tail and whitespace precedes `(`.
    let tail = &stripped[open + 1..];
    if tail.contains('(') || tail.contains(')') {
        return path;
    }
    let before = &stripped[..open];
    if before.ends_with(|c: char| c.is_whitespace()) {
        before.trim_end()
    } else {
        path
    }
}

/// Parses `git submodule status --recursive` output.
pub fn parse_submodule_entries(stdout: &str) -> Vec<SubmoduleView> {
    let mut entries = Vec::new();
    for raw in stdout.split('\n') {
        let line = raw.trim_end_matches('\r');
        let mut chars = line.chars();
        let Some(marker) = chars.next() else {
            continue;
        };
        if !matches!(marker, ' ' | '+' | 'U' | '-') {
            continue;
        }
        let rest = chars.as_str();
        let Some((hash, tail)) = rest.split_once(' ') else {
            continue;
        };
        if !(4..=64).contains(&hash.len())
            || !hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        {
            continue;
        }
        let path = if marker == '-' || marker == 'U' {
            tail
        } else {
            strip_describe_suffix(tail)
        };
        if path.is_empty() {
            continue;
        }
        entries.push(SubmoduleView {
            path: path.to_string(),
            state: submodule_state_for(marker),
        });
    }
    entries
}

/// Reads `git config --show-scope --get-regexp ^user\.(name|email)$`.
pub fn parse_author_identity(stdout: &str) -> AuthorIdentity {
    let mut identity = AuthorIdentity::default();
    for raw in stdout.split('\n') {
        let line = raw.trim_end_matches('\r');
        let Some((scope, rest)) = line.split_once('\t') else {
            continue;
        };
        if scope.is_empty() || !scope.chars().all(|c| c.is_alphanumeric() || c == '_') {
            continue;
        }
        let (key, value) = match rest.split_once(' ') {
            Some((k, v)) => (k, v),
            None => (rest, ""),
        };
        if key.eq_ignore_ascii_case("user.name") {
            identity.name = value.to_string();
            identity.name_scope = Some(scope.to_string());
        } else if key.eq_ignore_ascii_case("user.email") {
            identity.email = value.to_string();
            identity.email_scope = Some(scope.to_string());
        }
    }
    identity
}

pub fn author_identity_args(name: &str, email: &str, scope: &str) -> [Vec<String>; 2] {
    let flag = if scope == "global" {
        "--global"
    } else {
        "--local"
    };
    [
        vec![
            "config".into(),
            flag.into(),
            "user.name".into(),
            name.into(),
        ],
        vec![
            "config".into(),
            flag.into(),
            "user.email".into(),
            email.into(),
        ],
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_numstat_with_renames_and_binary() {
        let input = "10\t2\tsrc/a.rs\0-\t-\timg.png\03\t1\t\0old.rs\0new.rs\0";
        let counts = parse_numstat_counts(input);
        assert_eq!(
            counts.get("src/a.rs"),
            Some(&ChangeCounts {
                additions: Some(10),
                deletions: Some(2)
            })
        );
        assert_eq!(
            counts.get("img.png"),
            Some(&ChangeCounts {
                additions: None,
                deletions: None
            })
        );
        assert_eq!(
            counts.get("new.rs"),
            Some(&ChangeCounts {
                additions: Some(3),
                deletions: Some(1)
            })
        );
    }

    #[test]
    fn parses_submodule_entries_with_spaces_and_describe() {
        let out = " 0123456789abcdef0123456789abcdef01234567 vendor/bones (v3.1.0)\n\
                   -0123456789abcdef0123456789abcdef01234567 path with spaces\n\
                   +0123456789abcdef0123456789abcdef01234567 libs/sub (heads/main)\n";
        let entries = parse_submodule_entries(out);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].path, "vendor/bones");
        assert_eq!(entries[0].state, "upToDate");
        assert_eq!(entries[1].path, "path with spaces");
        assert_eq!(entries[1].state, "uninitialized");
        assert_eq!(entries[2].path, "libs/sub");
        assert_eq!(entries[2].state, "outOfDate");
    }

    #[test]
    fn reads_every_submodule_state_and_skips_other_lines() {
        let hash = "0123456789abcdef0123456789abcdef01234567";
        let out = format!(
            "warning: something\r\n {hash} nested/in a/lib (v3.1.0-1-g0200cd2)\r\nU{hash} both\n-{hash} lib (old) \n-{} sha256\n",
            "a".repeat(64)
        );
        let entries: Vec<_> = parse_submodule_entries(&out).into_iter().map(|e| (e.path, e.state)).collect();
        let expected = [
            ("nested/in a/lib", "upToDate"),
            ("both", "conflicted"),
            ("lib (old) ", "uninitialized"),
            ("sha256", "uninitialized"),
        ];
        assert_eq!(entries, expected.map(|(path, state)| (path.to_string(), state)));
        assert!(parse_submodule_entries("").is_empty());
    }

    #[test]
    fn splits_a_file_changed_on_both_sides_and_reads_renames_and_conflicts() {
        let status = "1 MM N... 100644 100644 100644 aaa bbb src/a b.ts\0? new.txt\0\
                      2 R. N... 100644 100644 100644 aaa bbb R100 to.ts\0from.ts\0\
                      u UU N... 1 1 1 1 a b c both.ts\0";
        let staged = parse_numstat_counts("3\t1\tsrc/a b.ts\01\t1\t\0from.ts\0to.ts\0");
        let unstaged = parse_numstat_counts("2\t0\tsrc/a b.ts\0");
        let changes = parse_working_tree_changes(status, &staged, &unstaged);
        let rows: Vec<_> = changes
            .iter()
            .map(|c| (c.path.as_str(), c.old_path.as_deref(), c.status, c.staged, c.additions))
            .collect();
        assert_eq!(
            rows,
            [
                ("src/a b.ts", None, "M", true, Some(3)),
                ("src/a b.ts", None, "M", false, Some(2)),
                ("new.txt", None, "U", false, None),
                ("to.ts", Some("from.ts"), "R", true, Some(1)),
                ("both.ts", None, "C", false, None),
            ]
        );
    }

    #[test]
    fn maps_upstreams_and_prefers_the_fetch_url_of_a_remote() {
        let upstreams = parse_upstreams("main\u{1f}origin/main\nlocal\u{1f}\n");
        assert_eq!(upstreams, BTreeMap::from([("main".to_string(), "origin/main".to_string())]));
        let remotes = parse_remotes("origin\thttps://f (fetch)\norigin\thttps://p (push)\nup\tgit@x:y (push)\n");
        let expected = [("origin", "https://f"), ("up", "git@x:y")];
        assert_eq!(remotes, expected.map(|(name, url)| (name.to_string(), url.to_string())).into());
    }

    #[test]
    fn reports_no_identity_without_a_scope() {
        assert_eq!(parse_author_identity(""), AuthorIdentity::default());
    }

    #[test]
    fn parses_author_identity_last_scope_wins() {
        let out = "global\tuser.name Global User\nglobal\tuser.email g@example.com\nlocal\tuser.name Local User\n";
        let id = parse_author_identity(out);
        assert_eq!(id.name, "Local User");
        assert_eq!(id.name_scope.as_deref(), Some("local"));
        assert_eq!(id.email, "g@example.com");
        assert_eq!(id.email_scope.as_deref(), Some("global"));
    }
}
