//! The section in a repository's `AGENTS.md` that tells AI agents about the
//! folders and skills of Commits, in the section format of `bones-ai`.

use std::ops::Range;

use serde::{Deserialize, Serialize};

const INSTRUCTIONS: &str = "## Commits

- Report work of several steps with the `transparent-agent` skill (writes local progress to `.transparent-agent/`; never commit it).
- Code reviews live in `.commits/reviews/` (with `.commits/AGENTS.md` describing the format and `.commits/exports/` for exported reports; never commit `.commits/`). Use the `commits-app` skill when asked to fix, answer, or write a review, or to open a branch or commit in Commits.";

const ANY_BEGIN: &str = "<!-- ai-section:begin id=";
const BEGIN: &str = "<!-- ai-section:begin id=commits mode=";
const END: &str = "<!-- ai-section:end id=commits -->";
const PERMANENT: &str = "permanent";

/// Whether `AGENTS.md` has the section, and with the text of this version.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    Missing,
    Current,
    Outdated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Change {
    Install,
    Update,
    Delete,
}

/// `agents_md` is the text of the file, or nothing when there is no file.
pub fn inspect(agents_md: Option<&str>) -> State {
    match find(agents_md.unwrap_or_default()) {
        Ok(Some(section)) if section.permanent && section.body == INSTRUCTIONS => State::Current,
        Ok(Some(_)) => State::Outdated,
        Ok(None) | Err(_) => State::Missing,
    }
}

/// The text of the file after the change, or nothing when the file is not to
/// exist: it had no other text. What is around the section keeps its bytes.
pub fn change(agents_md: Option<&str>, change: Change) -> Result<Option<String>, String> {
    let Some(text) = agents_md else {
        return Ok((change != Change::Delete).then(|| rendered("\n")));
    };
    let section = find(text)?;
    if change == Change::Delete {
        let Some(section) = section else {
            return Ok(Some(text.into()));
        };
        let before = &text[..section.range.start];
        // Installing added one blank line before the section.
        let blank = ["\n\r\n", "\n\n"].into_iter().find(|blank| before.ends_with(blank));
        let before = &before[..before.len() - blank.map_or(0, |blank| blank.len() - 1)];
        let rest = format!("{before}{}", &text[section.range.end..]);
        return Ok((!rest.trim().is_empty()).then_some(rest));
    }
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let new = rendered(newline);
    Ok(Some(match section {
        Some(Section { range, .. }) => format!("{}{new}{}", &text[..range.start], &text[range.end..]),
        None if text.is_empty() => new,
        None if text.ends_with('\n') => format!("{text}{newline}{new}"),
        None => format!("{text}{newline}{newline}{new}"),
    }))
}

fn rendered(newline: &str) -> String {
    format!("{BEGIN}{PERMANENT} -->\n{INSTRUCTIONS}\n{END}\n").replace('\n', newline)
}

struct Section {
    /// Both marker lines included.
    range: Range<usize>,
    permanent: bool,
    body: String,
}

/// Refuses markers that do not pair up: a guess could delete what the user
/// wrote between them.
fn find(text: &str) -> Result<Option<Section>, String> {
    let mut open: Option<(usize, usize, bool)> = None;
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        let start = offset;
        offset += line.len();
        let line = line.trim_end();
        if let Some((begin, body, permanent)) = open {
            if line == END {
                let body = text[body..start].replace("\r\n", "\n").trim().to_string();
                return Ok(Some(Section { range: begin..offset, permanent, body }));
            }
            if line.starts_with(ANY_BEGIN) {
                break;
            }
        } else if let Some(mode) = line.strip_prefix(BEGIN).and_then(|rest| rest.strip_suffix(" -->")) {
            open = Some((start, offset, mode == PERMANENT));
        }
    }
    match open {
        Some(_) => Err("AGENTS.md: the section \"commits\" has no end line. Add it, or remove the begin line.".into()),
        None => Ok(None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn changed(text: &str, by: Change) -> String {
        change(Some(text), by).unwrap().unwrap()
    }

    #[test]
    fn installs_updates_and_removes_the_section() {
        assert_eq!(inspect(None), State::Missing);
        assert_eq!(inspect(Some("# Project\n")), State::Missing);

        let installed = changed("# Project\n", Change::Install);
        assert!(installed.starts_with("# Project\n\n<!-- ai-section:begin id=commits mode=permanent -->\n## Commits\n"));
        assert_eq!(inspect(Some(&installed)), State::Current);

        let outdated = installed.replace("Report work", "Old instructions");
        assert_eq!(inspect(Some(&outdated)), State::Outdated);
        assert_eq!(changed(&outdated, Change::Update), installed);
        assert_eq!(changed(&installed, Change::Delete), "# Project\n");
        assert_eq!(changed("# Project\n", Change::Delete), "# Project\n");
    }

    #[test]
    fn a_file_with_nothing_else_is_created_and_removed() {
        let installed = change(None, Change::Install).unwrap().unwrap();
        assert_eq!(inspect(Some(&installed)), State::Current);
        assert_eq!(changed("", Change::Install), installed);
        assert_eq!(change(Some(&installed), Change::Delete), Ok(None));
        assert_eq!(change(None, Change::Delete), Ok(None));
    }

    #[test]
    fn keeps_windows_line_endings_and_a_missing_last_one() {
        let installed = changed("# Project\r\n\r\nNotes.\r\n", Change::Install);
        assert_eq!(installed.matches('\n').count(), installed.matches("\r\n").count());
        assert_eq!(inspect(Some(&installed)), State::Current);
        assert!(changed("Notes.", Change::Install).starts_with("Notes.\n\n<!--"));
    }

    #[test]
    fn reads_markers_with_trailing_spaces() {
        let text = "<!-- ai-section:begin id=commits mode=permanent -->   \nOld\n<!-- ai-section:end id=commits -->  \n";
        assert_eq!(inspect(Some(text)), State::Outdated);
        assert_eq!(changed(text, Change::Update).matches("ai-section:begin").count(), 1);
        assert_eq!(change(Some(text), Change::Delete), Ok(None));
    }

    #[test]
    fn a_section_without_an_end_is_left_alone() {
        let open = "<!-- ai-section:begin id=commits mode=permanent -->\nOld\n";
        let other = "<!-- ai-section:begin id=other mode=permanent -->\nMine\n<!-- ai-section:end id=commits -->\n";
        for text in [open.to_string(), format!("{open}{other}")] {
            assert_eq!(inspect(Some(&text)), State::Missing);
            for by in [Change::Install, Change::Update, Change::Delete] {
                assert!(change(Some(&text), by).unwrap_err().contains("no end line"));
            }
        }
    }
}
