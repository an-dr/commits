//! Runs the cases both products must answer the same way. The extension runs
//! the same file. Docs: Testing

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};

use commits_git::GitRunner;
use serde_json::{json, Value};

use super::queries::{context, review_store, GitQueries};
use super::settings_doc::default_settings;
use super::working_tree_actions::run_action;

const CASES: &str = include_str!("../../../../../packages/core-protocol/cases/git.json");
const DATE: &str = "1700000000 +0000";

/// How many cases run at the same time. Each has a repository of its own.
const WORKERS: usize = 6;

#[test]
fn answers_every_shared_case() {
    let cases: Vec<Value> = serde_json::from_str(CASES).unwrap();
    let next = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..WORKERS {
            scope.spawn(|| {
                while let Some(case) = cases.get(next.fetch_add(1, Ordering::Relaxed)) {
                    check(case);
                }
            });
        }
    });
}

fn check(case: &Value) {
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
        for field in ["status", "error"] {
            if expected[field] == "{error}" && reply[field].is_string() {
                expected[field] = reply[field].clone();
            }
        }
        assert_eq!(reply, expected, "{}, step {step}", case["name"]);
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
            // The developer's own settings would change the replies.
            ("tag.gpgsign", "false"),
            ("diff.noprefix", "false"),
            ("diff.mnemonicPrefix", "false"),
        ] {
            self.git(&["config", key, value]).unwrap();
        }
        for step in steps {
            if let Some(file) = step["write"].as_str() {
                let file = self.path.join(file);
                std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                std::fs::write(file, step["text"].as_str().unwrap()).unwrap();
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
                let name = |key: &String| self.fill(&json!(key)).as_str().unwrap().to_string();
                Value::Object(fields.iter().map(|(key, field)| (name(key), self.fill(field))).collect())
            }
            _ => value.clone(),
        }
    }

    fn answer(&self, message: &Value) -> Value {
        GitQueries::new(self.runner.clone())
            .answer(&self.name(), message, context(&default_settings()))
            .or_else(|| review_store(&self.runner, &self.name(), message))
            .or_else(|| run_action(&self.runner, &self.name(), message))
            .expect("a query or an action")
    }
}
