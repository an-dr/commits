//! Repository health facts, verdict contract (docs/repository-health.md), and async reader.

use std::path::Path;

use commits_git::GitRunner;
use serde::{Deserialize, Serialize};

use crate::repository_state::repository_state;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthFacts {
    pub exists: bool,
    pub is_repo: bool,
    pub conflicted: usize,
    pub operation: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub changes: usize,
    pub detached: bool,
    pub has_commits: bool,
    pub has_upstream: bool,
    pub has_remote: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Verdict {
    pub id: &'static str,
    pub label: &'static str,
    pub urgency: &'static str,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct WorkingTreeStatus {
    pub changed: usize,
    pub staged: usize,
    pub conflicts: usize,
    pub untracked: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RepositoryHealth {
    pub repository: String,
    pub facts: HealthFacts,
    pub verdict: Verdict,
    pub branch: Option<String>,
    pub head: Option<String>,
    pub working_tree: WorkingTreeStatus,
}

pub const VERDICTS: [Verdict; 11] = [
    Verdict { id: "missing", label: "Missing", urgency: "warning" },
    Verdict { id: "not-a-repo", label: "Not a repository", urgency: "warning" },
    Verdict { id: "conflicted", label: "Conflicts", urgency: "warning" },
    Verdict { id: "in-progress", label: "In progress", urgency: "caution" },
    Verdict { id: "diverged", label: "Diverged", urgency: "caution" },
    Verdict { id: "behind", label: "Behind", urgency: "advisory" },
    Verdict { id: "dirty", label: "Uncommitted", urgency: "caution" },
    Verdict { id: "ahead", label: "Unpushed", urgency: "advisory" },
    Verdict { id: "detached", label: "Detached HEAD", urgency: "caution" },
    Verdict { id: "unpublished", label: "Unpublished", urgency: "advisory" },
    Verdict { id: "clean", label: "Clean", urgency: "normal" },
];

/// First-match precedence is the published repository-health contract.
pub fn verdict_of(facts: &HealthFacts) -> Verdict {
    if !facts.exists {
        VERDICTS[0]
    } else if !facts.is_repo {
        VERDICTS[1]
    } else if facts.conflicted > 0 {
        VERDICTS[2]
    } else if facts.operation.is_some() {
        VERDICTS[3]
    } else if facts.ahead > 0 && facts.behind > 0 {
        VERDICTS[4]
    } else if facts.behind > 0 {
        VERDICTS[5]
    } else if facts.changes > 0 {
        VERDICTS[6]
    } else if facts.ahead > 0 {
        VERDICTS[7]
    } else if facts.detached && facts.has_commits {
        VERDICTS[8]
    } else if !facts.has_upstream && facts.has_remote && facts.has_commits {
        VERDICTS[9]
    } else {
        VERDICTS[10]
    }
}

pub struct ParsedStatus {
    pub ahead: usize,
    pub behind: usize,
    pub changes: usize,
    pub conflicted: usize,
    pub detached: bool,
    pub has_upstream: bool,
    pub branch: Option<String>,
    pub working_tree: WorkingTreeStatus,
}

pub fn parse_status(status: &str) -> ParsedStatus {
    let mut out = ParsedStatus {
        ahead: 0,
        behind: 0,
        changes: 0,
        conflicted: 0,
        detached: false,
        has_upstream: false,
        branch: None,
        working_tree: WorkingTreeStatus::default(),
    };
    for line in status.lines() {
        let line = line.trim_end_matches('\r');
        if let Some(branch) = line.strip_prefix("# branch.head ") {
            out.detached = branch == "(detached)";
            out.branch = if out.detached {
                None
            } else {
                Some(branch.to_string())
            };
        } else if line.starts_with("# branch.upstream ") {
            out.has_upstream = true;
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            if let Some((a, b)) = ab.split_once(' ') {
                if let (Some(a), Some(b)) = (a.strip_prefix('+'), b.strip_prefix('-')) {
                    if let (Ok(ahead), Ok(behind)) = (a.parse(), b.parse()) {
                        out.ahead = ahead;
                        out.behind = behind;
                    }
                }
            }
        } else if line.starts_with("u ") {
            out.changes += 1;
            out.conflicted += 1;
            out.working_tree.conflicts += 1;
        } else if line.starts_with("? ") {
            out.changes += 1;
            out.working_tree.untracked += 1;
        } else if line.starts_with("1 ") || line.starts_with("2 ") {
            out.changes += 1;
            let bytes = line.as_bytes();
            if bytes.len() >= 4 {
                if bytes[2] != b'.' {
                    out.working_tree.staged += 1;
                }
                if bytes[3] != b'.' {
                    out.working_tree.changed += 1;
                }
            }
        }
    }
    out
}

/// Reads full health facts for `repository` (safe to run on a worker thread).
pub fn read_health(runner: &GitRunner, repository: &str) -> RepositoryHealth {
    let state = repository_state(Path::new(repository));
    if !state.exists || !state.is_repo {
        let facts = HealthFacts {
            exists: state.exists,
            is_repo: state.is_repo,
            operation: state.operation,
            ..HealthFacts::default()
        };
        let verdict = verdict_of(&facts);
        return RepositoryHealth {
            repository: repository.to_string(),
            facts,
            verdict,
            branch: None,
            head: None,
            working_tree: WorkingTreeStatus::default(),
        };
    }

    let env = vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())];
    let status_res = runner.run_simple(
        repository,
        vec![
            "status".into(),
            "--porcelain=v2".into(),
            "--branch".into(),
            "--untracked-files=normal".into(),
        ],
        env.clone(),
        15_000,
    );
    let head_res = runner.run_simple(
        repository,
        vec!["rev-parse".into(), "--verify".into(), "HEAD".into()],
        env.clone(),
        15_000,
    );
    let remote_res = runner.run_simple(repository, vec!["remote".into()], env, 15_000);

    let parsed = if status_res.is_ok() {
        parse_status(&status_res.stdout_lossy())
    } else {
        parse_status("")
    };
    let head = if head_res.is_ok() {
        let h = head_res.stdout_lossy().trim().to_string();
        (!h.is_empty()).then_some(h)
    } else {
        None
    };
    let has_remote = remote_res.is_ok() && !remote_res.stdout_lossy().trim().is_empty();

    let facts = HealthFacts {
        exists: state.exists,
        is_repo: state.is_repo,
        conflicted: parsed.conflicted,
        operation: state.operation,
        ahead: parsed.ahead,
        behind: parsed.behind,
        changes: parsed.changes,
        detached: parsed.detached,
        has_commits: head.is_some(),
        has_upstream: parsed.has_upstream,
        has_remote,
    };
    let verdict = verdict_of(&facts);
    RepositoryHealth {
        repository: repository.to_string(),
        facts,
        verdict,
        branch: parsed.branch,
        head,
        working_tree: parsed.working_tree,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verdict_precedence_matches_contract() {
        let mut facts = HealthFacts {
            exists: true,
            is_repo: true,
            has_commits: true,
            has_upstream: true,
            has_remote: true,
            ..HealthFacts::default()
        };
        assert_eq!(verdict_of(&facts).id, "clean");
        facts.ahead = 2;
        assert_eq!(verdict_of(&facts).id, "ahead");
        facts.changes = 1;
        assert_eq!(verdict_of(&facts).id, "dirty");
        facts.behind = 1;
        assert_eq!(verdict_of(&facts).id, "diverged");
        facts.operation = Some("rebase".into());
        assert_eq!(verdict_of(&facts).id, "in-progress");
        facts.conflicted = 1;
        assert_eq!(verdict_of(&facts).id, "conflicted");
    }

    #[test]
    fn passes_all_published_conformance_vectors() {
        let raw = include_str!("repository-health.vectors.json");
        let doc: serde_json::Value = serde_json::from_str(raw).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(!cases.is_empty());
        for case in cases {
            let name = case["name"].as_str().unwrap_or("unnamed");
            let facts: HealthFacts = serde_json::from_value(case["facts"].clone()).unwrap();
            let expected = case["verdict"].as_str().unwrap();
            assert_eq!(verdict_of(&facts).id, expected, "vector failed: {name}");
        }
    }
}
