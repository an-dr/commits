//! Everything that changes a repository: the page's message goes to the shared core.

use commits_core::action::Action;
use commits_core::operation::Operation;
use commits_git::GitRunner;
use serde::Deserialize;
use serde_json::{json, Value};

use super::core_host::run_operation;

/// Runs the action a page message asks for and returns the reply, or `None`
/// when the message is not an action.
pub fn run_action(runner: &GitRunner, repo: &str, message: &Value) -> Option<Value> {
    let status = match Action::deserialize(message) {
        Ok(Action::Unknown) => return None,
        Ok(_) if repo.is_empty() => json!("No repository is open."),
        Ok(action) => run_operation(runner, repo, Operation::Action { message: action }),
        Err(error) => json!(format!("The page sent an incomplete request: {error}")),
    };
    let mut reply = json!({ "command": message["command"], "status": status });
    if message["command"] == "remoteOperation" {
        reply["operation"] = message["operation"].clone();
    }
    Some(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git")
            .current_dir(dir)
            .args(args)
            .output()
            .expect("git must run");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn init_repo(dir: &Path) {
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.name", "Test"]);
        git(dir, &["config", "user.email", "test@example.com"]);
    }

    #[test]
    fn discard_files_restores_clean_submodule_and_refuses_dirty_submodule() {
        let sub_src = tempfile::tempdir().unwrap();
        init_repo(sub_src.path());
        git(sub_src.path(), &["commit", "--allow-empty", "-m", "sub 1"]);
        let recorded = git(sub_src.path(), &["rev-parse", "HEAD"]);
        git(sub_src.path(), &["commit", "--allow-empty", "-m", "sub 2"]);
        let second = git(sub_src.path(), &["rev-parse", "HEAD"]);

        let parent = tempfile::tempdir().unwrap();
        init_repo(parent.path());
        git(
            parent.path(),
            &[
                "-c",
                "protocol.file.allow=always",
                "submodule",
                "add",
                sub_src.path().to_str().unwrap(),
                "sub",
            ],
        );
        git(parent.path(), &["-C", "sub", "checkout", &recorded]);
        git(parent.path(), &["add", "sub"]);
        git(parent.path(), &["commit", "-m", "pin submodule"]);

        // Move submodule to second commit and discard cleanly.
        git(parent.path(), &["-C", "sub", "checkout", &second]);
        let runner = GitRunner::new(4);
        let repo = parent.path().to_str().unwrap();
        let discard = json!({ "command": "discardFiles", "files": ["sub"], "untracked": false });
        assert_eq!(run_action(&runner, repo, &discard).unwrap()["status"], Value::Null);
        assert_eq!(git(parent.path(), &["-C", "sub", "rev-parse", "HEAD"]), recorded);

        // Dirty submodule must be refused.
        std::fs::write(parent.path().join("sub").join("dirty.txt"), "wip\n").unwrap();
        let reply = run_action(&runner, repo, &discard).unwrap();
        let err = reply["status"].as_str().unwrap();
        assert!(err.contains("uncommitted changes of its own"), "unexpected error: {err}");
    }
}
