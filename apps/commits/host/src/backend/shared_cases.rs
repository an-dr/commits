//! Runs the cases both products must answer the same way. The extension runs
//! the same file. Docs: Testing

use std::path::Path;

use commits_git::GitRunner;
use serde_json::{json, Value};

use super::graph_backend::GitGraphBackend;
use super::in_progress::read_in_progress;
use super::working_tree_actions::run_action;

const CASES: &str = include_str!("../../../../../packages/core-protocol/cases/git.json");
const DATE: &str = "1700000000 +0000";

#[test]
fn answers_every_shared_case() {
    let cases: Vec<Value> = serde_json::from_str(CASES).unwrap();
    for case in cases {
        let directory = tempfile::tempdir().unwrap();
        let repository = Repository { path: directory.path(), runner: GitRunner::new(2) };
        repository.set_up(case["setup"].as_array().unwrap());
        for (step, exchange) in case["exchange"].as_array().unwrap().iter().enumerate() {
            if let Some(args) = exchange["git"].as_array() {
                let args: Vec<&str> = args.iter().filter_map(Value::as_str).collect();
                assert_eq!(repository.git(&args).unwrap(), exchange["prints"], "{}, step {step}", case["name"]);
                continue;
            }
            let reply = repository.answer(&repository.fill(&exchange["message"]));
            let mut expected = repository.fill(&exchange["reply"]);
            if expected["status"] == "{error}" && reply["status"].is_string() {
                expected["status"] = reply["status"].clone();
            }
            assert_eq!(reply, expected, "{}, step {step}", case["name"]);
        }
    }
}

struct Repository<'a> {
    path: &'a Path,
    runner: GitRunner,
}

impl Repository<'_> {
    fn name(&self) -> String {
        self.path.to_string_lossy().into_owned()
    }

    fn git(&self, args: &[&str]) -> Result<String, String> {
        let env = ["GIT_AUTHOR_DATE", "GIT_COMMITTER_DATE"].map(|name| (name.into(), DATE.into()));
        let args = args.iter().map(|arg| (*arg).to_string()).collect();
        let result = self.runner.run_simple(self.name(), args, env.to_vec(), 15_000);
        if result.is_ok() {
            Ok(result.stdout_lossy().trim().to_string())
        } else {
            Err(result.error_message())
        }
    }

    fn set_up(&self, steps: &[Value]) {
        self.git(&["init", "-b", "main"]).unwrap();
        for (key, value) in [
            ("user.name", "Case Author"),
            ("user.email", "author@example.com"),
            ("commit.gpgsign", "false"),
            ("core.autocrlf", "false"),
        ] {
            self.git(&["config", key, value]).unwrap();
        }
        for step in steps {
            if let Some(file) = step["write"].as_str() {
                std::fs::write(self.path.join(file), step["text"].as_str().unwrap()).unwrap();
            } else if let Some(file) = step["delete"].as_str() {
                std::fs::remove_file(self.path.join(file)).unwrap();
            } else {
                let args: Vec<&str> = step["git"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
                let result = self.git(&args);
                assert_eq!(result.is_err(), step["fails"] == json!(true), "git {args:?}: {result:?}");
            }
        }
    }

    /// Replaces `{repo}` with the path and `{<revision>}` with its hash.
    fn fill(&self, value: &Value) -> Value {
        match value {
            Value::String(text) => match text.strip_prefix('{').and_then(|rest| rest.strip_suffix('}')) {
                Some("repo") => json!(self.name()),
                // Any error text: Git's own words differ between versions.
                Some("error") => value.clone(),
                Some(revision) => json!(self.git(&["rev-parse", revision]).unwrap()),
                None => value.clone(),
            },
            Value::Array(items) => items.iter().map(|item| self.fill(item)).collect(),
            Value::Object(fields) => {
                Value::Object(fields.iter().map(|(key, field)| (key.clone(), self.fill(field))).collect())
            }
            _ => value.clone(),
        }
    }

    fn answer(&self, message: &Value) -> Value {
        let repo = self.name();
        let graph = GitGraphBackend::new(self.runner.clone());
        let text = |key: &str| message[key].as_str().unwrap_or_default();
        match text("command") {
            "repoInProgress" => {
                json!({ "command": "repoInProgress", "state": read_in_progress(&self.runner, &repo) })
            }
            "commitDetails" => graph.load_commit_details(&repo, text("commitHash")),
            "commitFileStats" => graph.load_commit_file_stats(&repo, text("commitHash")),
            "workingTreeChanges" => graph.load_working_tree_changes(&repo),
            "fullDiffContent" => graph.load_full_diff(
                &repo,
                text("fromHash"),
                text("toHash"),
                text("oldFilePath"),
                text("newFilePath"),
                text("type"),
                message["staged"].as_bool(),
            ),
            _ => run_action(&self.runner, &repo, message).expect("a known command"),
        }
    }
}
