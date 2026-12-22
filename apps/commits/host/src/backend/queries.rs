//! Everything the page asks about a repository: its message goes to the shared
//! core, which reads through this host and writes the reply.

use std::time::{SystemTime, UNIX_EPOCH};

use commits_core::operation::Operation;
use commits_core::query::{Context, DateType, Query};
use commits_core::review_store::ReviewStore;
use commits_git::GitRunner;
use serde::Deserialize;
use serde_json::{json, Value};

use super::core_host::{run_cached_operation, run_operation};
use super::output_cache::OutputCache;

pub struct GitQueries {
    runner: GitRunner,
    cache: OutputCache,
}

impl GitQueries {
    pub fn new(runner: GitRunner) -> Self {
        Self { runner, cache: OutputCache::default() }
    }

    /// Forgets the history read so far: the repository changed.
    pub fn invalidate(&self, repo: &str) {
        self.cache.invalidate(repo);
    }

    /// The reply to a page message, or nothing when it is not a complete query.
    pub fn answer(&self, repo: &str, message: &Value, context: Context) -> Option<Value> {
        let query = Query::deserialize(message).ok().filter(|query| !matches!(query, Query::Unknown))?;
        if repo.is_empty() {
            return without_repository(message);
        }
        Some(run_cached_operation(&self.runner, &self.cache, repo, Operation::Query { message: query, context }))
    }

    /// The commit that the changes from one commit to another start at.
    pub fn diff_base(&self, repo: &str, from: &str, to: &str) -> String {
        let operation = Operation::DiffBase { from: from.to_string(), to: to.to_string() };
        run_operation(&self.runner, repo, operation).as_str().unwrap_or_default().to_string()
    }
}

/// The reply to a page message about review files, or nothing when it is not complete.
pub fn review_store(runner: &GitRunner, repo: &str, message: &Value) -> Option<Value> {
    let message = ReviewStore::deserialize(message).ok()?;
    Some(run_operation(runner, repo, Operation::ReviewStore { message }))
}

/// What a reply depends on beside the repository, from the app's settings and the clock.
pub fn context(settings: &Value) -> Context {
    let core = &settings["core"];
    Context {
        now: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs() as i64),
        date_type: DateType::deserialize(&core["commits.dateType"]).unwrap_or_default(),
        show_uncommitted_changes: core["commits.showUncommittedChanges"] != false,
    }
}

/// What the page shows while no repository is open. It asks nothing else then.
fn without_repository(message: &Value) -> Option<Value> {
    let error = "No repository is open.";
    let mut reply = match message["command"].as_str()? {
        "authorIdentity" => json!({ "name": "", "email": "", "nameScope": null, "emailScope": null, "error": error }),
        "loadBranches" => json!({ "branches": [], "head": null, "isRepo": false, "hard": message["hard"] == true }),
        "loadCommits" => json!({ "commits": [], "head": null, "moreCommitsAvailable": false, "hard": message["hard"] == true }),
        "repoInProgress" => json!({ "state": null }),
        "workingTreeChanges" => json!({ "changes": [], "error": error }),
        _ => return None,
    };
    reply["command"] = message["command"].clone();
    Some(reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    use crate::backend::settings_doc::default_settings;
    use crate::backend::working_tree_actions::run_action;

    struct Repo {
        folder: tempfile::TempDir,
        runner: GitRunner,
        queries: GitQueries,
    }

    impl Repo {
        fn new() -> Self {
            let runner = GitRunner::new(2);
            let repo = Self { folder: tempfile::tempdir().unwrap(), queries: GitQueries::new(runner.clone()), runner };
            repo.git(&["init", "-b", "main"]);
            for (key, value) in [("user.name", "T"), ("user.email", "t@example.com"), ("core.autocrlf", "false")] {
                repo.git(&["config", key, value]);
            }
            repo
        }

        fn path(&self) -> &Path {
            self.folder.path()
        }

        fn git(&self, args: &[&str]) -> String {
            git(&self.runner, self.path(), args)
        }

        fn commit(&self, file: &str, text: &str) -> String {
            std::fs::write(self.path().join(file), text).unwrap();
            self.git(&["add", "."]);
            self.git(&["commit", "-m", file]);
            self.git(&["rev-parse", "HEAD"])
        }

        fn ask(&self, message: Value) -> Value {
            self.queries.answer(&self.path().to_string_lossy(), &message, context(&default_settings())).unwrap()
        }

        fn history(&self, max_commits: usize) -> Vec<String> {
            let message = json!({ "command": "loadCommits", "maxCommits": max_commits, "showRemoteBranches": true });
            let reply = self.ask(message);
            reply["commits"].as_array().unwrap().iter().map(|c| c["message"].as_str().unwrap().to_string()).collect()
        }
    }

    fn git(runner: &GitRunner, folder: &Path, args: &[&str]) -> String {
        let args = args.iter().map(|arg| (*arg).to_string()).collect();
        let result = runner.run_simple(folder.to_string_lossy(), args, vec![], 10_000);
        assert!(result.is_ok(), "git failed: {}", result.error_message());
        result.stdout_lossy().trim().to_string()
    }

    #[test]
    fn the_history_is_read_again_only_after_a_change_but_the_working_tree_always() {
        let repo = Repo::new();
        repo.commit("first", "one\n");
        assert_eq!(repo.history(10), ["first"]);
        repo.commit("second", "two\n");
        std::fs::write(repo.path().join("new"), "").unwrap();
        assert_eq!(repo.history(10), ["Uncommitted Changes (1)", "first"]);
        repo.queries.invalidate(&repo.path().to_string_lossy());
        assert_eq!(repo.history(10), ["Uncommitted Changes (1)", "second", "first"]);
    }

    #[test]
    fn the_settings_choose_the_date_and_the_uncommitted_row() {
        let repo = Repo::new();
        repo.commit("first", "one\n");
        let dates = [("GIT_AUTHOR_DATE", "1000000000 +0000"), ("GIT_COMMITTER_DATE", "1100000000 +0000")];
        let env = dates.map(|(name, date)| (name.to_string(), date.to_string())).to_vec();
        let amend = ["commit", "--amend", "--reset-author", "--no-edit"].map(String::from).to_vec();
        assert!(repo.runner.run_simple(repo.path().to_string_lossy(), amend, env, 10_000).is_ok());
        std::fs::write(repo.path().join("new"), "").unwrap();

        let dates = |core: Value| -> Vec<i64> {
            let message = json!({ "command": "loadCommits", "maxCommits": 10, "showRemoteBranches": true });
            let context = context(&json!({ "core": core }));
            let reply = repo.queries.answer(&repo.path().to_string_lossy(), &message, context).unwrap();
            reply["commits"].as_array().unwrap().iter().map(|commit| commit["date"].as_i64().unwrap()).collect()
        };
        assert_eq!(dates(json!({}))[1..], [1_000_000_000]);
        let core = json!({ "commits.dateType": "Commit Date", "commits.showUncommittedChanges": false });
        assert_eq!(dates(core), [1_100_000_000]);
    }

    #[test]
    fn without_a_repository_the_page_gets_empty_replies() {
        let ask = |message| GitQueries::new(GitRunner::new(1)).answer("", &message, Context::default());
        assert_eq!(ask(json!({ "command": "repoInProgress" })), Some(json!({ "command": "repoInProgress", "state": null })));
        let branches = ask(json!({ "command": "loadBranches", "showRemoteBranches": true, "hard": true })).unwrap();
        assert_eq!((&branches["isRepo"], &branches["hard"]), (&json!(false), &json!(true)));
        assert_eq!(ask(json!({ "command": "commitDetails", "commitHash": "abcd" })), None);
        // Neither a query nor complete.
        assert_eq!(ask(json!({ "command": "stageFiles", "files": [] })), None);
        assert_eq!(ask(json!({ "command": "loadCommits" })), None);
    }

    #[test]
    fn an_edited_rename_is_one_file_on_either_side_of_the_index() {
        let repo = Repo::new();
        let body: String = (1..30).map(|n| format!("line {n}\n")).collect();
        repo.commit("old.txt", &body);
        std::fs::remove_file(repo.path().join("old.txt")).unwrap();
        std::fs::write(repo.path().join("new [1].txt"), format!("{body}edited\n")).unwrap();
        let index = std::fs::read(repo.path().join(".git/index")).unwrap();
        let files = |staged: bool| {
            let reply = repo.ask(json!({ "command": "workingTreeChanges" }));
            let changes = reply["changes"].as_array().unwrap().clone();
            changes.into_iter().filter(|c| c["staged"] == staged).collect::<Vec<_>>()
        };
        let diff = |staged: Option<bool>| {
            repo.ask(json!({
                "command": "fullDiffContent", "fromHash": "*", "toHash": "*", "type": "R", "staged": staged,
                "oldFilePath": "old.txt", "newFilePath": "new [1].txt",
            }))
        };

        let unstaged = files(false);
        assert_eq!((unstaged.len(), &unstaged[0]["oldPath"], &unstaged[0]["additions"]), (1, &json!("old.txt"), &json!(1)));
        assert_eq!(index, std::fs::read(repo.path().join(".git/index")).unwrap());
        let shown = diff(Some(false));
        assert!(shown["diff"].as_str().unwrap().contains("+edited") && !shown["diff"].as_str().unwrap().contains("-line 1\n"));

        let stage = json!({ "command": "stageFiles", "files": ["old.txt", "new [1].txt"] });
        run_action(&repo.runner, &repo.path().to_string_lossy(), &stage).unwrap();
        std::fs::write(repo.path().join("new [1].txt"), format!("{body}edited\nagain\n")).unwrap();
        assert_eq!((files(true).len(), &files(true)[0]["editedSinceStaged"]), (1, &json!(true)));
        let shown = diff(None);
        assert!(shown["diff"].as_str().unwrap().contains("+again"));
        assert_eq!(shown["oldContent"], body);
    }

    #[test]
    fn a_partial_clone_downloads_files_only_when_asked() {
        let source = Repo::new();
        source.git(&["config", "uploadpack.allowFilter", "true"]);
        let first = source.commit("a", "one\ntwo\n");
        let second = source.commit("b", "three\n");
        let parent = tempfile::tempdir().unwrap();
        let url = format!("file://{}", source.path().to_string_lossy().replace('\\', "/"));
        git(&source.runner, parent.path(), &["clone", "--filter=blob:none", "--no-checkout", &url, "partial"]);
        let partial = parent.path().join("partial");
        // Downloads the file of the second commit.
        git(&source.runner, &partial, &["cat-file", "-e", "HEAD:b"]);

        let stats = |download: bool| {
            let message = json!({ "command": "commitStats", "requestId": 1, "hashes": [second, first], "download": download });
            source.queries.answer(&partial.to_string_lossy(), &message, Context::default()).unwrap()["stats"].clone()
        };
        assert_eq!(stats(false), json!({ &second: [1, 0] }));
        git(&source.runner, &partial, &["remote", "set-url", "origin", &format!("{url}-gone")]);
        assert_eq!(stats(true), json!({ &second: [1, 0] }));
        git(&source.runner, &partial, &["remote", "set-url", "origin", &url]);
        assert_eq!(stats(true), json!({ &second: [1, 0], &first: [2, 0] }));
        assert_eq!(stats(false), json!({ &second: [1, 0], &first: [2, 0] }));
    }

    #[test]
    fn a_linked_worktree_has_its_own_operation_in_progress() {
        let repo = Repo::new();
        repo.commit("f", "base\n");
        repo.commit("f", "main\n");
        let parent = tempfile::tempdir().unwrap();
        let linked = parent.path().join("linked");
        repo.git(&["worktree", "add", "--detach", &linked.to_string_lossy(), "main~1"]);
        std::fs::write(linked.join("f"), "topic\n").unwrap();
        git(&repo.runner, &linked, &["commit", "-am", "topic"]);
        let pick = vec!["rebase".into(), "main".into()];
        assert!(!repo.runner.run_simple(linked.to_string_lossy(), pick, vec![], 10_000).is_ok());

        let state = |folder: &Path| {
            let message = json!({ "command": "repoInProgress" });
            repo.queries.answer(&folder.to_string_lossy(), &message, Context::default()).unwrap()["state"].clone()
        };
        assert_eq!(state(repo.path()), Value::Null);
        let linked = state(&linked);
        assert_eq!((&linked["type"], &linked["subject"]), (&json!("rebase"), &json!("topic")));
        assert_eq!(linked["rebaseContext"], json!({ "branch": "detached HEAD", "onto": "main" }));
    }

    #[test]
    fn a_file_outside_the_repository_is_not_read() {
        let repo = Repo::new();
        repo.commit("f", "one\n");
        let message = |path: &str| json!({ "command": "fullDiffContent", "fromHash": "*", "toHash": "*", "oldFilePath": path, "newFilePath": path, "type": "U" });
        let outside = tempfile::NamedTempFile::new().unwrap();
        std::fs::write(outside.path(), "secret").unwrap();
        for path in [format!("../{}", outside.path().file_name().unwrap().to_string_lossy()), outside.path().to_string_lossy().into_owned()] {
            let reply = repo.ask(message(&path));
            assert_eq!((&reply["newExists"], &reply["newContent"]), (&json!(false), &Value::Null));
        }
        std::fs::write(repo.path().join("latin"), b"caf\xe9\n").unwrap();
        assert_eq!(repo.ask(message("latin"))["newContent"], "caf\u{fffd}\n");
    }
}
