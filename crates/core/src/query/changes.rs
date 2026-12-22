//! The files that differ between two commits.

use std::collections::HashMap;

use serde::Serialize;

use crate::git_parsers::ChangeCounts;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileChange {
    pub old_file_path: String,
    pub new_file_path: String,
    #[serde(rename = "type")]
    pub kind: &'static str,
    /// Left out while the lines are not counted; `null` for a binary file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub additions: Option<Option<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deletions: Option<Option<i64>>,
}

/// Reads a `--name-status -z` listing.
pub fn parse_file_changes(listing: &str) -> Vec<FileChange> {
    let mut fields = listing.split('\0');
    let mut changes = Vec::new();
    while let (Some(status), Some(old)) = (fields.next(), fields.next()) {
        // Only a renamed or copied file has a second path.
        let new = if status.starts_with(['R', 'C']) { fields.next().unwrap_or(old) } else { old };
        let (old, kind) = match status.as_bytes().first() {
            Some(b'A') => (old, "A"),
            // The original of a copy is unchanged, so the copy is a new file.
            Some(b'C') => (new, "A"),
            Some(b'D') => (old, "D"),
            Some(b'R') => (old, "R"),
            // A file that became a link, for example, is a change like any other.
            Some(b'M' | b'T') => (old, "M"),
            _ => continue,
        };
        changes.push(FileChange {
            old_file_path: old.to_string(),
            new_file_path: new.to_string(),
            kind,
            additions: None,
            deletions: None,
        });
    }
    changes
}

/// Adds the line counts. A file without one keeps `null` for both.
pub fn count_changes(changes: &mut [FileChange], counts: &HashMap<String, ChangeCounts>) {
    for change in changes {
        let counted = counts.get(&change.new_file_path);
        change.additions = Some(counted.and_then(|c| c.additions));
        change.deletions = Some(counted.and_then(|c| c.deletions));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_kind_of_change() {
        let changes = parse_file_changes("A\0é \"x\".txt\0R087\0old\0new\0D\0gone\0T\0link\0C100\0from\0copy\0X\0?\0");
        let read: Vec<_> =
            changes.iter().map(|c| (c.kind, c.old_file_path.as_str(), c.new_file_path.as_str())).collect();
        assert_eq!(
            read,
            [("A", "é \"x\".txt", "é \"x\".txt"), ("R", "old", "new"), ("D", "gone", "gone"), ("M", "link", "link"), ("A", "copy", "copy")]
        );
        assert_eq!(parse_file_changes(""), []);
    }
}
