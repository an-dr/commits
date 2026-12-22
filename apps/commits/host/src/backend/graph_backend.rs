//! Native Git graph queries and bounded LRU projection cache.
//! All methods are synchronous and designed to run on background worker threads.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::sync::Mutex;
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use commits_git::GitRunner;
use serde::Serialize;
use serde_json::{json, Value};

use commits_core::git_parsers::{
    parse_author_identity, parse_numstat_counts, parse_remotes, parse_upstreams,
    join_unstaged_renames, parse_working_tree_changes, GitWorkingTreeChange,
};

pub const MAX_LOADED_COMMITS: usize = 2_000;
/// Compares a merge with its first parent only. With `-m`, a merge that changes
/// nothing there would show its difference from the second parent instead.
const FIRST_PARENT: &str = "--diff-merges=first-parent";
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const UNCOMMITTED: &str = "*";
const UNCOMPARABLE_REVISIONS: &str = "These two rows cannot be compared in the standalone host yet.";
const READ_TIMEOUT_MS: u32 = 15_000;
/// The files of two screens of commits, over a slow connection.
const DOWNLOAD_TIMEOUT_MS: u32 = 300_000;
/// Walking the history of a large repository without a commit-graph file takes this long.
const HISTORY_TIMEOUT_MS: u32 = 60_000;
/// Keeps a command line within what Windows takes.
const MAX_STATS_COMMITS: usize = 200;
/// Beyond this many untracked files, looking for renames would cost more than it tells.
const MAX_RENAME_CANDIDATES: usize = 1000;
const MAX_PROJECTIONS_PER_REPO: usize = 24;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRef {
    pub hash: String,
    pub name: String,
    #[serde(rename = "type")]
    pub ref_type: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitNode {
    pub hash: String,
    pub parent_hashes: Vec<String>,
    pub author: String,
    pub email: String,
    pub date: i64,
    pub message: String,
    pub refs: Vec<GitRef>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub old_file_path: String,
    pub new_file_path: String,
    #[serde(rename = "type")]
    pub change_type: &'static str,
    /// Left out while the lines are not counted; `null` for a binary file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub additions: Option<Option<i64>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deletions: Option<Option<i64>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitDetails {
    pub hash: String,
    pub parents: Vec<String>,
    pub author: String,
    pub email: String,
    pub date: i64,
    pub committer: String,
    pub body: String,
    pub file_changes: Vec<GitFileChange>,
}

#[derive(Clone)]
struct CachedHistory {
    commits: Vec<GitCommitNode>,
    head: Option<String>,
    more_commits_available: bool,
}

#[derive(Default)]
struct RepoCacheEntry {
    generation: u64,
    order: VecDeque<String>,
    projections: HashMap<String, (u64, CachedHistory)>,
}

#[derive(Default)]
struct GraphCache {
    repos: HashMap<String, RepoCacheEntry>,
}

impl GraphCache {
    fn get(&mut self, repo: &str, key: &str) -> Option<CachedHistory> {
        let entry = self.repos.get_mut(repo)?;
        let (gen, value) = entry.projections.get(key)?;
        if *gen != entry.generation {
            return None;
        }
        let cloned = value.clone();
        if let Some(pos) = entry.order.iter().position(|k| k == key) {
            entry.order.remove(pos);
        }
        entry.order.push_back(key.to_string());
        Some(cloned)
    }

    fn set(&mut self, repo: &str, key: String, value: CachedHistory) {
        let entry = self.repos.entry(repo.to_string()).or_default();
        let gen = entry.generation;
        if let Some(pos) = entry.order.iter().position(|k| k == &key) {
            entry.order.remove(pos);
        }
        entry.order.push_back(key.clone());
        entry.projections.insert(key, (gen, value));
        while entry.order.len() > MAX_PROJECTIONS_PER_REPO {
            if let Some(oldest) = entry.order.pop_front() {
                entry.projections.remove(&oldest);
            }
        }
    }

    fn invalidate(&mut self, repo: &str) {
        let entry = self.repos.entry(repo.to_string()).or_default();
        entry.generation = entry.generation.wrapping_add(1);
        entry.projections.clear();
        entry.order.clear();
    }
}

pub struct GitGraphBackend {
    runner: GitRunner,
    cache: Mutex<GraphCache>,
}

impl GitGraphBackend {
    pub fn new(runner: GitRunner) -> Self {
        Self {
            runner,
            cache: Mutex::new(GraphCache::default()),
        }
    }

    pub fn invalidate(&self, repo: &str) {
        self.cache.lock().unwrap().invalidate(repo);
    }

    fn run_read(&self, repo: &str, args: Vec<String>) -> commits_git::GitResult {
        self.run_read_within(READ_TIMEOUT_MS, repo, args)
    }

    fn run_read_within(&self, timeout_ms: u32, repo: &str, args: Vec<String>) -> commits_git::GitResult {
        self.runner.run_simple(
            repo,
            args,
            vec![("GIT_OPTIONAL_LOCKS".into(), "0".into())],
            timeout_ms,
        )
    }

    /// Runs independent reads at the same time, as far as the runner allows, and
    /// returns their results in order.
    fn run_reads<const N: usize>(&self, repo: &str, commands: [&[&str]; N]) -> [commits_git::GitResult; N] {
        thread::scope(|scope| {
            commands
                .map(|args| {
                    let args = args.iter().map(|arg| (*arg).to_string()).collect();
                    scope.spawn(move || self.run_read(repo, args))
                })
                .map(|read| read.join().expect("a Git read does not panic"))
        })
    }

    pub fn load_commits(
        &self,
        repo: &str,
        branch_name: &str,
        branches: Option<&[String]>,
        max_commits: usize,
        show_remote_branches: bool,
        hard: bool,
    ) -> Value {
        let max_commits = max_commits.clamp(1, MAX_LOADED_COMMITS);
        let mut log_args = vec![
            "log".into(),
            format!("--max-count={}", max_commits + 1),
            "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%s".into(),
            "--date-order".into(),
        ];
        let selected: Vec<String> = match branches {
            Some(list) => list.iter().filter(|b| !b.is_empty()).cloned().collect(),
            None if !branch_name.is_empty() => vec![branch_name.to_string()],
            None => Vec::new(),
        };
        if !selected.is_empty() {
            for branch in selected {
                if !branch.starts_with('-') {
                    log_args.push(branch);
                }
            }
        } else {
            log_args.push("--branches".into());
            log_args.push("--tags".into());
            if show_remote_branches {
                log_args.push("--remotes".into());
            }
        }

        let mut ref_args = vec!["show-ref".into()];
        if !show_remote_branches {
            ref_args.push("--heads".into());
            ref_args.push("--tags".into());
        }
        ref_args.push("-d".into());
        ref_args.push("--head".into());

        let status_args = vec![
            "status".into(),
            "--porcelain=v1".into(),
            "--untracked-files=normal".into(),
        ];
        let key = serde_json::to_string(&(&log_args, &ref_args)).unwrap_or_default();

        if let Some(cached) = self.cache.lock().unwrap().get(repo, &key) {
            let status = self.run_read(repo, status_args);
            let status_text = if status.is_ok() {
                status.stdout_lossy()
            } else {
                String::new()
            };
            return history_response(&cached, &status_text, hard);
        }

        let (log_res, refs_res, status_res) = thread::scope(|scope| {
            let refs = scope.spawn(|| self.run_read(repo, ref_args));
            let status = scope.spawn(|| self.run_read(repo, status_args));
            let log = self.run_read_within(HISTORY_TIMEOUT_MS, repo, log_args);
            let joined = "a Git read does not panic";
            (log, refs.join().expect(joined), status.join().expect(joined))
        });

        let refs_text = if refs_res.is_ok() {
            refs_res.stdout_lossy()
        } else {
            String::new()
        };
        let log_text = if log_res.is_ok() {
            log_res.stdout_lossy()
        } else {
            String::new()
        };
        let status_text = if status_res.is_ok() {
            status_res.stdout_lossy()
        } else {
            String::new()
        };

        let (head, refs) = parse_refs(&refs_text);
        // A repository without a commit has no branch to list, which is no failure.
        if !log_res.is_ok() && !refs.is_empty() {
            return json!({
                "command": "loadCommits",
                "commits": [],
                "head": head,
                "moreCommitsAvailable": false,
                "hard": hard,
                "error": log_res.error_message(),
            });
        }
        let mut commits = parse_commits(&log_text);
        let more_commits_available = commits.len() > max_commits;
        if more_commits_available {
            commits.truncate(max_commits);
        }
        attach_refs(&mut commits, refs);

        let history = CachedHistory {
            commits,
            head,
            more_commits_available,
        };
        if log_res.is_ok() && refs_res.is_ok() {
            self.cache.lock().unwrap().set(repo, key, history.clone());
        }
        history_response(&history, &status_text, hard)
    }

    pub fn load_branches(&self, repo: &str, show_remote_branches: bool, hard: bool) -> Value {
        let mut branch_args = vec!["for-each-ref", "--format=%(refname)", "refs/heads"];
        if show_remote_branches {
            branch_args.push("refs/remotes");
        }
        let [branches_res, head_res, upstreams_res, remotes_res, default_remote_res, tags_res, ab_res] = self
            .run_reads(
                repo,
                [
                    &branch_args,
                    &["symbolic-ref", "--quiet", "--short", "HEAD"],
                    &["for-each-ref", "--format=%(refname:short)%1f%(upstream:short)", "refs/heads"],
                    &["remote", "--verbose"],
                    &["config", "--get", "remote.pushDefault"],
                    &["for-each-ref", "--format=%(refname:short)", "refs/tags"],
                    &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"],
                ],
            );

        let mut branches: Vec<String> = success_text(&branches_res)
            .lines()
            .filter(|line| !line.is_empty() && !line.ends_with("/HEAD"))
            .map(|ref_name| {
                if let Some(rest) = ref_name.strip_prefix("refs/heads/") {
                    rest.to_string()
                } else if let Some(rest) = ref_name.strip_prefix("refs/remotes/") {
                    format!("remotes/{rest}")
                } else {
                    ref_name.to_string()
                }
            })
            .collect();

        let head_str = success_text(&head_res).trim().to_string();
        let head = (!head_str.is_empty()).then_some(head_str);
        if let Some(ref h) = head {
            branches.retain(|b| b != h);
            branches.insert(0, h.clone());
        }

        let default_remote_str = success_text(&default_remote_res).trim().to_string();
        let default_remote = (!default_remote_str.is_empty()).then_some(default_remote_str);

        let tags: Vec<String> = success_text(&tags_res)
            .lines()
            .filter(|l| !l.is_empty())
            .map(str::to_string)
            .collect();

        let ahead_behind = {
            let text = success_text(&ab_res);
            let mut parts = text.split_whitespace();
            match (
                parts.next().and_then(|a| a.parse::<u64>().ok()),
                parts.next().and_then(|b| b.parse::<u64>().ok()),
            ) {
                (Some(ahead), Some(behind)) => Some(json!({ "ahead": ahead, "behind": behind })),
                _ => None,
            }
        };

        json!({
            "command": "loadBranches",
            "branches": branches,
            "head": head,
            "hard": hard,
            "isRepo": branches_res.is_ok(),
            "upstreams": parse_upstreams(&success_text(&upstreams_res)),
            "remotes": parse_remotes(&success_text(&remotes_res)),
            "defaultRemote": default_remote,
            "tags": tags,
            "aheadBehind": ahead_behind,
        })
    }

    /// The tags of `origin`, or `null` when it does not answer. Apart from
    /// [`Self::load_branches`], because the network can be slow.
    pub fn load_remote_tags(&self, repo: &str) -> Value {
        let [listing] = self.run_reads(repo, [&["ls-remote", "--tags", "--refs", "origin"]]);
        let tags = listing.is_ok().then(|| {
            let text = listing.stdout_lossy();
            let names = text.lines().filter_map(|line| Some(line.split_once("\trefs/tags/")?.1));
            names.map(|tag| (tag.to_string(), json!("origin"))).collect::<serde_json::Map<_, _>>()
        });
        json!({ "command": "remoteTags", "repo": repo, "tags": tags })
    }

    /// How many lines each commit adds and deletes. A commit is left out when a
    /// partial clone does not have its files and they are not, or cannot be,
    /// downloaded.
    pub fn load_commit_stats(&self, repo: &str, request_id: &Value, hashes: &[&str], download: bool) -> Value {
        let mut commits: Vec<&str> = hashes.iter().copied().filter(|hash| is_revision(hash)).collect();
        commits.truncate(MAX_STATS_COMMITS);
        let [partial] = self.run_reads(repo, [&["config", "--get-regexp", r"^remote\..*\.promisor$"]]);
        if partial.is_ok() {
            let config = partial.stdout_lossy();
            let remote = config.lines().find_map(|line| Some(line.strip_prefix("remote.")?.rsplit_once(".promisor ")?.0));
            self.retain_complete(repo, &mut commits, remote.filter(|_| download));
        }
        let stats = if commits.is_empty() {
            HashMap::new()
        } else {
            parse_commit_stats(&self.log_commits(repo, &["--numstat"], &commits))
        };
        json!({ "command": "commitStats", "requestId": request_id, "stats": stats })
    }

    /// Keeps the commits whose files are all here. Git waits for seconds at the
    /// first missing one, so it is never to look for one. With `download_from`,
    /// the missing files are downloaded from that remote first.
    fn retain_complete(&self, repo: &str, commits: &mut Vec<&str>, download_from: Option<&str>) {
        if commits.is_empty() {
            return;
        }
        let listing = self.log_commits(repo, &["--raw", "--no-abbrev", "--no-renames"], commits);
        let files = parse_commit_files(&listing);
        let all: HashSet<&str> = files.values().flatten().copied().collect();
        let mut missing = self.missing_files(repo, &all);
        if let Some(remote) = download_from.filter(|_| !missing.is_empty()) {
            self.download_files(repo, remote, &missing);
            // What did not arrive is still missing, whatever the download says.
            missing = self.missing_files(repo, &all);
        }
        commits.retain(|hash| {
            files.get(hash).is_some_and(|ids| ids.iter().all(|id| !missing.contains(*id)))
        });
    }

    fn missing_files(&self, repo: &str, ids: &HashSet<&str>) -> HashSet<String> {
        let input: String = ids.iter().flat_map(|id| [*id, "\n"]).collect();
        let args = vec!["cat-file".into(), "--batch-check".into()];
        let check = self.runner.run_with_input(repo, args, without_downloads(), READ_TIMEOUT_MS, input.into());
        if check.is_ok() {
            return success_text(&check).lines().filter_map(|line| Some(line.strip_suffix(" missing")?.to_string())).collect();
        }
        // Git before 2.44 stops at the first missing file instead of naming it,
        // so ask instead for every object that is here.
        let args = ["cat-file", "--batch-check=%(objectname)", "--batch-all-objects"].map(str::to_string).to_vec();
        let all = self.runner.run_simple(repo, args, without_downloads(), READ_TIMEOUT_MS);
        if !all.is_ok() {
            // Nothing is known to be here, so nothing is counted.
            return ids.iter().map(|id| (*id).to_string()).collect();
        }
        let listing = success_text(&all);
        let here: HashSet<&str> = listing.lines().collect();
        ids.iter().filter(|id| !here.contains(**id)).map(|id| (*id).to_string()).collect()
    }

    /// Downloads files by object id in one go, with the command Git runs itself for
    /// a missing file. Git on its own would connect to the remote once per commit.
    fn download_files(&self, repo: &str, remote: &str, ids: &HashSet<String>) {
        let args = [
            "-c",
            "fetch.negotiationAlgorithm=noop",
            "fetch",
            remote,
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            "--no-auto-gc",
            "--recurse-submodules=no",
            "--filter=blob:none",
            "--stdin",
        ];
        let args = args.map(str::to_string).to_vec();
        let input: String = ids.iter().flat_map(|id| [id.as_str(), "\n"]).collect();
        let env = vec![("GIT_TERMINAL_PROMPT".into(), "0".into())];
        self.runner.run_with_input(repo, args, env, DOWNLOAD_TIMEOUT_MS, input.into());
    }

    fn log_commits(&self, repo: &str, format: &[&str], commits: &[&str]) -> String {
        let args = ["log", "--no-walk=unsorted", "--format=%x1e%H"];
        let args = args.iter().chain(format).chain(commits).map(|arg| (*arg).to_string()).collect();
        success_text(&self.runner.run_simple(repo, args, without_downloads(), READ_TIMEOUT_MS))
    }

    /// A commit and the files it changes, without counting their lines: that can
    /// take far longer, and [`Self::load_commit_file_stats`] does it.
    pub fn load_commit_details(&self, repo: &str, commit_hash: &str) -> Value {
        if !is_revision(commit_hash) {
            return json!({ "command": "commitDetails", "commitDetails": null });
        }
        let format = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%cn%x1f%B";
        let [meta, names] = self.run_reads(
            repo,
            [
                &["show", "--quiet", "--no-color", format, commit_hash],
                &["diff-tree", "--name-status", "-r", FIRST_PARENT, "-M", "--root", commit_hash],
            ],
        );
        if !meta.is_ok() {
            return json!({ "command": "commitDetails", "commitDetails": null });
        }
        let details = parse_commit_details(&meta.stdout_lossy(), after_hash(&names.stdout_lossy()));
        json!({ "command": "commitDetails", "commitDetails": details })
    }

    /// How many lines a commit adds and deletes in each of its files. A partial
    /// clone downloads the files for it.
    pub fn load_commit_file_stats(&self, repo: &str, commit_hash: &str) -> Value {
        let stats = is_revision(commit_hash).then(|| {
            let args = ["diff-tree", "--numstat", "-r", FIRST_PARENT, "-M", "--root", commit_hash];
            self.run_read_within(DOWNLOAD_TIMEOUT_MS, repo, args.map(str::to_string).to_vec())
        });
        let stats = stats.filter(commits_git::GitResult::is_ok).map(|counted| parse_file_counts(after_hash(&counted.stdout_lossy())));
        json!({ "command": "commitFileStats", "commitHash": commit_hash, "stats": stats })
    }

    pub fn load_working_tree_changes(&self, repo: &str) -> Value {
        if repo.is_empty() {
            return json!({ "command": "workingTreeChanges", "changes": [], "error": "No repository is open." });
        }
        let status = self.run_read(
            repo,
            vec![
                "status".into(),
                "--porcelain=v2".into(),
                "-z".into(),
                "--untracked-files=all".into(),
            ],
        );
        if !status.is_ok() {
            return json!({
                "command": "workingTreeChanges",
                "changes": [],
                "error": first_line_error(&status, "Unable to read the working tree.")
            });
        }
        let staged = self.run_read(
            repo,
            vec![
                "diff".into(),
                "--numstat".into(),
                "--find-renames".into(),
                "-z".into(),
                "--cached".into(),
            ],
        );
        let unstaged = self.run_read(
            repo,
            vec![
                "diff".into(),
                "--numstat".into(),
                "--find-renames".into(),
                "-z".into(),
            ],
        );
        let changes = parse_working_tree_changes(
            &status.stdout_lossy(),
            &parse_numstat_counts(&success_text(&staged)),
            &parse_numstat_counts(&success_text(&unstaged)),
        );
        let renames = self.unstaged_renames(repo, &changes).unwrap_or_default();
        let changes = join_unstaged_renames(changes, &renames);
        json!({ "command": "workingTreeChanges", "changes": changes, "error": null })
    }

    /// The renames among unstaged deletions and untracked files, as a numstat
    /// listing. Git compares only files its index knows, so the untracked ones
    /// are added to a copy of the index; the repository's own index is never
    /// written. Any failure means no renames, which leaves the two rows Git
    /// reported.
    fn unstaged_renames(&self, repo: &str, changes: &[GitWorkingTreeChange]) -> Option<String> {
        let untracked: Vec<&str> = changes
            .iter()
            .filter(|c| c.status == "U")
            .map(|c| c.path.as_str())
            .collect();
        let deleted = changes.iter().any(|c| !c.staged && c.status == "D");
        if !deleted || untracked.is_empty() || untracked.len() > MAX_RENAME_CANDIDATES {
            return None;
        }
        let git_dir = self.run_read(repo, vec!["rev-parse".into(), "--absolute-git-dir".into()]);
        if !git_dir.is_ok() {
            return None;
        }
        let scratch = tempfile::Builder::new().prefix("commits-index-").tempdir().ok()?;
        let index = scratch.path().join("index");
        let paths = scratch.path().join("paths");
        std::fs::copy(Path::new(git_dir.stdout_lossy().trim()).join("index"), &index).ok()?;
        std::fs::write(&paths, untracked.join("\0")).ok()?;
        let run = |args: Vec<String>| {
            let env = vec![
                ("GIT_OPTIONAL_LOCKS".into(), "0".into()),
                ("GIT_INDEX_FILE".into(), index.to_string_lossy().into_owned()),
            ];
            let result = self.runner.run_simple(repo, args, env, READ_TIMEOUT_MS);
            result.is_ok().then(|| result.stdout_lossy().to_string())
        };
        run(vec![
            "--literal-pathspecs".into(),
            "add".into(),
            "--intent-to-add".into(),
            format!("--pathspec-from-file={}", paths.display()),
            "--pathspec-file-nul".into(),
        ])?;
        run(vec![
            "diff".into(),
            "--numstat".into(),
            "--find-renames".into(),
            "--diff-filter=R".into(),
            "-z".into(),
        ])
    }

    pub fn load_author_identity(&self, repo: &str) -> Value {
        if repo.is_empty() {
            return json!({
                "command": "authorIdentity",
                "name": "",
                "email": "",
                "nameScope": null,
                "emailScope": null,
                "error": "No repository is open."
            });
        }
        let result = self.run_read(
            repo,
            vec![
                "config".into(),
                "--show-scope".into(),
                "--get-regexp".into(),
                "^user\\.(name|email)$".into(),
            ],
        );
        let failed = result.status != commits_git::STATUS_OK
            || (result.exit_code != 0 && result.exit_code != 1);
        if failed {
            return json!({
                "command": "authorIdentity",
                "name": "",
                "email": "",
                "nameScope": null,
                "emailScope": null,
                "error": first_line_error(&result, "Unable to read the Git author identity.")
            });
        }
        let identity = parse_author_identity(&result.stdout_lossy());
        json!({
            "command": "authorIdentity",
            "name": identity.name,
            "email": identity.email,
            "nameScope": identity.name_scope,
            "emailScope": identity.email_scope,
            "error": null
        })
    }

    /// Answers one `reviewGit` request: the small Git reads reviews need
    /// beyond diffs (ADR-027). Every revision is validated before it reaches Git.
    pub fn review_git(&self, repo: &str, message: &Value) -> Value {
        let op = message.get("op").and_then(Value::as_str).unwrap_or("");
        let arg = |key: &str| {
            message
                .get(key)
                .and_then(Value::as_str)
                .filter(|value| is_ref_like(value))
                .map(str::to_string)
        };
        let invalid = || Err("Invalid revision.".to_string());
        let result: Result<Value, String> = match op {
            "tree" => match arg("hash") {
                Some(hash) => {
                    let out = self.run_read(repo, vec!["ls-tree".into(), "-r".into(), "--name-only".into(), "-z".into(), hash]);
                    if out.is_ok() {
                        let paths: Vec<String> = out.stdout_lossy().split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect();
                        Ok(json!({ "paths": paths }))
                    } else {
                        Err(first_line_error(&out, "Unable to list the files of the commit."))
                    }
                }
                None => invalid(),
            },
            "range" => match (arg("base"), arg("head")) {
                (Some(base), Some(head)) => {
                    let out = self.run_read(repo, vec!["rev-list".into(), "--max-count=5000".into(), format!("{base}..{head}")]);
                    if out.is_ok() {
                        let hashes: Vec<String> = out.stdout_lossy().lines().map(str::to_string).collect();
                        Ok(json!({ "hashes": hashes }))
                    } else {
                        Err(first_line_error(&out, "Unable to list the commits of the range."))
                    }
                }
                _ => invalid(),
            },
            "resolve" => match arg("ref") {
                Some(name) => {
                    let out = self.run_read(repo, vec!["rev-parse".into(), "--verify".into(), "--quiet".into(), format!("{name}^{{commit}}")]);
                    let hash = out.stdout_lossy().trim().to_string();
                    Ok(json!({ "hash": if out.is_ok() && !hash.is_empty() { Value::from(hash) } else { Value::Null } }))
                }
                None => invalid(),
            },
            "mergeBase" => match (arg("a"), arg("b")) {
                (Some(a), Some(b)) => {
                    let out = self.run_read(repo, vec!["merge-base".into(), a, b]);
                    let hash = out.stdout_lossy().trim().to_string();
                    Ok(json!({ "hash": if out.is_ok() && !hash.is_empty() { Value::from(hash) } else { Value::Null } }))
                }
                _ => invalid(),
            },
            "isAncestor" => match (arg("ancestor"), arg("descendant")) {
                (Some(ancestor), Some(descendant)) => {
                    let out = self.run_read(repo, vec!["merge-base".into(), "--is-ancestor".into(), ancestor, descendant]);
                    Ok(json!({ "result": out.is_ok() }))
                }
                _ => invalid(),
            },
            "files" => match (arg("base"), arg("head")) {
                (Some(base), Some(head)) => {
                    let comparison = self.load_comparison(repo, &base, &head);
                    match comparison.get("error").and_then(Value::as_str) {
                        Some(error) => Err(error.to_string()),
                        None => Ok(json!({ "fileChanges": comparison["fileChanges"].clone() })),
                    }
                }
                _ => invalid(),
            },
            "show" => match (arg("hash"), message.get("path").and_then(Value::as_str)) {
                (Some(hash), Some(path)) if is_repo_path(path) => {
                    let out = self.run_read(repo, vec!["show".into(), format!("{hash}:{path}")]);
                    let (_, content) = read_blob(&out);
                    Ok(json!({ "content": content }))
                }
                _ => invalid(),
            },
            "author" => {
                let out = self.run_read(repo, vec!["config".into(), "user.name".into()]);
                Ok(json!({ "name": out.stdout_lossy().trim() }))
            }
            "heads" => {
                let out = self.run_read(repo, vec!["for-each-ref".into(), "--format=%(objectname) %(refname:short)".into(), "refs/heads".into()]);
                if out.is_ok() {
                    let mut heads = serde_json::Map::new();
                    for line in out.stdout_lossy().lines() {
                        if let Some((hash, name)) = line.split_once(' ') {
                            heads.insert(name.to_string(), Value::from(hash));
                        }
                    }
                    Ok(json!({ "heads": heads }))
                } else {
                    Err(first_line_error(&out, "Unable to list the branches."))
                }
            }
            _ => Err(format!("Unknown review Git operation '{op}'.")),
        };
        let mut response = match result {
            Ok(body) => body,
            Err(error) => json!({ "error": error }),
        };
        response["command"] = json!("reviewGit");
        response["op"] = json!(op);
        response["requestId"] = message.get("requestId").cloned().unwrap_or(Value::Null);
        if response.get("error").is_none() {
            response["error"] = Value::Null;
        }
        response
    }

    pub fn load_comparison(&self, repo: &str, from_hash: &str, to_hash: &str) -> Value {
        if !is_revision(from_hash) || !is_revision(to_hash) {
            return json!({ "command": "commitComparison", "fileChanges": [], "error": UNCOMPARABLE_REVISIONS });
        }
        let names = self.run_read(
            repo,
            vec![
                "diff".into(),
                "--no-color".into(),
                "--no-ext-diff".into(),
                "-M".into(),
                "-r".into(),
                "--name-status".into(),
                from_hash.into(),
                to_hash.into(),
            ],
        );
        let stats = self.run_read(
            repo,
            vec![
                "diff".into(),
                "--no-color".into(),
                "--no-ext-diff".into(),
                "-M".into(),
                "-r".into(),
                "--numstat".into(),
                from_hash.into(),
                to_hash.into(),
            ],
        );
        if !names.is_ok() {
            return json!({
                "command": "commitComparison",
                "fileChanges": [],
                "error": first_line_error(&names, "Unable to compare the selected commits.")
            });
        }
        let file_changes = parse_file_changes(&names.stdout_lossy(), Some(&stats.stdout_lossy()));
        json!({ "command": "commitComparison", "fileChanges": file_changes, "error": null })
    }

    pub fn resolve_diff_base(&self, repo: &str, from_hash: &str, to_hash: &str) -> String {
        if from_hash != to_hash {
            return from_hash.to_string();
        }
        let res = self.run_read(
            repo,
            vec![
                "rev-list".into(),
                "--parents".into(),
                "-n".into(),
                "1".into(),
                from_hash.into(),
            ],
        );
        let text = success_text(&res);
        let tokens: Vec<&str> = text.split_whitespace().collect();
        if tokens.len() > 1 {
            tokens[1].to_string()
        } else {
            EMPTY_TREE.to_string()
        }
    }

    pub fn load_full_diff(
        &self,
        repo: &str,
        from_hash: &str,
        to_hash: &str,
        old_file_path: &str,
        new_file_path: &str,
        change_type: &str,
        staged: Option<bool>,
    ) -> Value {
        if to_hash == UNCOMMITTED {
            return self.load_working_tree_diff(repo, old_file_path, new_file_path, change_type, staged);
        }
        if !is_revision(from_hash) || !is_revision(to_hash) {
            return unreadable_full_diff();
        }
        let old_rev = self.resolve_diff_base(repo, from_hash, to_hash);
        let mut diff_args = vec![
            "diff".into(),
            "--no-color".into(),
            "--no-ext-diff".into(),
            "-M".into(),
            old_rev.clone(),
            to_hash.into(),
            "--".into(),
        ];
        if old_file_path != new_file_path && !old_file_path.is_empty() {
            diff_args.push(old_file_path.into());
        }
        diff_args.push(new_file_path.into());
        let diff_res = self.run_read(repo, diff_args);
        let old_blob = if change_type == "A" {
            (false, None)
        } else {
            let res = self.run_read(repo, vec!["show".into(), format!("{old_rev}:{old_file_path}")]);
            read_blob(&res)
        };
        let new_blob = if change_type == "D" {
            (false, None)
        } else {
            let res = self.run_read(repo, vec!["show".into(), format!("{to_hash}:{new_file_path}")]);
            read_blob(&res)
        };
        let diff = if diff_res.is_ok() {
            Some(diff_res.stdout_lossy())
        } else {
            None
        };
        json!({
            "command": "fullDiffContent",
            "diff": diff,
            "oldContent": old_blob.1,
            "newContent": new_blob.1,
            "oldExists": old_blob.0,
            "newExists": new_blob.0,
        })
    }

    /// One file of the working tree: the staged side, the unstaged side, or,
    /// with no side named, everything since HEAD.
    fn load_working_tree_diff(
        &self,
        repo: &str,
        old_file_path: &str,
        new_file_path: &str,
        change_type: &str,
        staged: Option<bool>,
    ) -> Value {
        // An empty revision reads the index: `git show :<path>`.
        let old_revision = if staged == Some(false) { "" } else { "HEAD" };
        let old_spec = format!("{old_revision}:{old_file_path}");
        let staged_side = staged == Some(true);
        let renamed = change_type == "R" && old_file_path != new_file_path;
        let mut diff_args = vec!["diff".into(), "--no-color".into(), "--no-ext-diff".into(), "-M".into()];
        if staged_side {
            diff_args.push("--cached".into());
        } else if renamed {
            // The new side may be untracked, which a plain diff leaves out;
            // naming the old blob compares the two files themselves.
            diff_args.push(old_spec.clone());
        } else if staged.is_none() {
            diff_args.push("HEAD".into());
        }
        diff_args.push("--".into());
        if staged_side && renamed {
            diff_args.push(old_file_path.into());
        }
        diff_args.push(new_file_path.into());
        let diff_res = self.run_read(repo, diff_args);

        let old_blob = if change_type == "A" || change_type == "U" {
            (false, None)
        } else {
            let res = self.run_read(repo, vec!["show".into(), old_spec]);
            read_blob(&res)
        };

        let new_blob = if change_type == "D" {
            (false, None)
        } else if staged_side {
            let res = self.run_read(repo, vec!["show".into(), format!(":{new_file_path}")]);
            read_blob(&res)
        } else {
            match commits_os::read_repository_file(Path::new(repo), new_file_path) {
                Ok(Some(content)) => (true, Some(content)),
                _ => (false, None),
            }
        };

        let diff = if change_type == "U"
            || (!old_blob.0
                && new_blob.0
                && diff_res.is_ok()
                && diff_res.stdout_lossy().is_empty())
        {
            new_blob
                .1
                .as_deref()
                .map(|content| addition_diff(new_file_path, content))
        } else if diff_res.is_ok() {
            Some(diff_res.stdout_lossy())
        } else {
            None
        };

        json!({
            "command": "fullDiffContent",
            "diff": diff,
            "oldContent": old_blob.1,
            "newContent": new_blob.1,
            "oldExists": old_blob.0,
            "newExists": new_blob.0,
        })
    }
}

fn unreadable_full_diff() -> Value {
    json!({
        "command": "fullDiffContent",
        "diff": null,
        "oldContent": null,
        "newContent": null,
        "oldExists": false,
        "newExists": false,
    })
}

fn history_response(history: &CachedHistory, status_text: &str, hard: bool) -> Value {
    let changed = status_text.lines().filter(|l| !l.is_empty()).count();
    let mut commits = Vec::with_capacity(history.commits.len() + 1);
    if changed > 0 {
        if let Some(ref head) = history.head {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            commits.push(GitCommitNode {
                hash: UNCOMMITTED.into(),
                parent_hashes: vec![head.clone()],
                author: UNCOMMITTED.into(),
                email: String::new(),
                date: now,
                message: format!("Uncommitted Changes ({changed})"),
                refs: Vec::new(),
            });
        }
    }
    commits.extend(history.commits.iter().cloned());
    json!({
        "command": "loadCommits",
        "commits": commits,
        "head": history.head,
        "moreCommitsAvailable": history.more_commits_available,
        "hard": hard,
    })
}

fn without_downloads() -> Vec<(String, String)> {
    vec![
        ("GIT_OPTIONAL_LOCKS".into(), "0".into()),
        ("GIT_NO_LAZY_FETCH".into(), "1".into()),
    ]
}

/// The content each commit of a `--raw` listing changes, before and after, by object id.
fn parse_commit_files(output: &str) -> HashMap<&str, Vec<&str>> {
    let mut commits = HashMap::new();
    for record in output.split('\u{1e}').skip(1) {
        let mut ids = Vec::new();
        for line in record.lines().filter_map(|line| line.strip_prefix(':')) {
            let columns: Vec<&str> = line.split([' ', '\t']).collect();
            let &[old_mode, new_mode, old_id, new_id, ..] = columns.as_slice() else {
                continue;
            };
            // A submodule's commit is not in this repository, and no id is all zeros.
            let contents = [(old_mode, old_id), (new_mode, new_id)].into_iter();
            ids.extend(contents.filter(|(mode, id)| *mode != "160000" && id.bytes().any(|b| b != b'0')).map(|(_, id)| id));
        }
        if let Some(hash) = record.lines().next() {
            commits.insert(hash, ids);
        }
    }
    commits
}

fn parse_commit_stats(output: &str) -> HashMap<String, (u64, u64)> {
    let count = |record: &str| {
        let mut lines = record.lines();
        let hash = lines.next()?.to_string();
        let (mut additions, mut deletions) = (0, 0);
        for line in lines {
            let mut columns = line.split('\t').map(str::parse::<u64>);
            // A binary file has "-" for both.
            if let (Some(Ok(added)), Some(Ok(deleted))) = (columns.next(), columns.next()) {
                additions += added;
                deletions += deleted;
            }
        }
        Some((hash, (additions, deletions)))
    };
    output.split('\u{1e}').skip(1).filter_map(count).collect()
}

/// A branch, tag or hash Git may be given as one argument: never an option,
/// no whitespace, no range or revision syntax.
fn is_ref_like(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && !value.starts_with('-')
        && !value.contains("..")
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'-' | b'_' | b'.' | b'+'))
}

/// A repository-relative file path for `git show <rev>:<path>`: no absolute
/// path, no `..` segment, no newline.
fn is_repo_path(path: &str) -> bool {
    !path.is_empty()
        && !path.starts_with('/')
        && !path.contains('\n')
        && !path.contains(':')
        && path.split(['/', '\\']).all(|segment| segment != "..")
}

fn is_revision(value: &str) -> bool {
    (4..=64).contains(&value.len()) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn read_blob(result: &commits_git::GitResult) -> (bool, Option<String>) {
    if !result.is_ok() || result.stdout.contains(&0) {
        return (false, None);
    }
    (true, Some(result.stdout_lossy()))
}

fn success_text(result: &commits_git::GitResult) -> String {
    if result.is_ok() {
        result.stdout_lossy()
    } else {
        String::new()
    }
}

fn first_line_error(result: &commits_git::GitResult, fallback: &str) -> String {
    let err = result.stderr_lossy();
    let trimmed = err.trim();
    let text = if !trimmed.is_empty() {
        trimmed
    } else {
        let out = result.stdout_lossy();
        let trimmed_out = out.trim();
        if !trimmed_out.is_empty() {
            return trimmed_out.lines().next().unwrap_or(fallback).to_string();
        }
        return fallback.to_string();
    };
    text.lines().next().unwrap_or(fallback).to_string()
}

fn addition_diff(path: &str, content: &str) -> String {
    if content.is_empty() {
        return String::new();
    }
    let mut lines: Vec<&str> = content.split('\n').collect();
    let ends_with_newline = lines.last() == Some(&"");
    if ends_with_newline {
        lines.pop();
    }
    let mut out = Vec::with_capacity(lines.len() + 7);
    out.push(format!("diff --git a/{path} b/{path}"));
    out.push("new file mode 100644".into());
    out.push("--- /dev/null".into());
    out.push(format!("+++ b/{path}"));
    out.push(format!("@@ -0,0 +1,{} @@", lines.len()));
    for line in lines {
        out.push(format!("+{line}"));
    }
    if !ends_with_newline {
        out.push("\\ No newline at end of file".into());
    }
    out.push(String::new());
    out.join("\n")
}

fn parse_commits(output: &str) -> Vec<GitCommitNode> {
    let mut commits = Vec::new();
    for record in output.split('\u{1e}') {
        if record.is_empty() {
            continue;
        }
        let Some(header) = record.lines().next() else {
            continue;
        };
        let fields: Vec<&str> = header.split('\u{1f}').collect();
        if fields.len() != 6 {
            continue;
        }
        let parent_hashes = if fields[1].is_empty() {
            Vec::new()
        } else {
            fields[1].split(' ').map(str::to_string).collect()
        };
        commits.push(GitCommitNode {
            hash: fields[0].to_string(),
            parent_hashes,
            author: fields[2].to_string(),
            email: fields[3].to_string(),
            date: fields[4].parse::<i64>().unwrap_or(0),
            message: fields[5].to_string(),
            refs: Vec::new(),
        });
    }
    commits
}

fn parse_refs(output: &str) -> (Option<String>, Vec<GitRef>) {
    let mut head = None;
    let mut refs: Vec<GitRef> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for line in output.lines().filter(|l| !l.is_empty()) {
        let Some((hash, reference)) = line.split_once(' ') else {
            continue;
        };
        if hash.is_empty() {
            continue;
        }
        if reference == "HEAD" {
            head = Some(hash.to_string());
            continue;
        }
        let peeled = reference.ends_with("^{}");
        let item = if let Some(name) = reference.strip_prefix("refs/heads/") {
            Some(GitRef {
                hash: hash.to_string(),
                name: name.to_string(),
                ref_type: "head",
            })
        } else if let Some(name) = reference.strip_prefix("refs/remotes/") {
            Some(GitRef {
                hash: hash.to_string(),
                name: name.to_string(),
                ref_type: "remote",
            })
        } else if let Some(name) = reference.strip_prefix("refs/tags/") {
            let clean = name.strip_suffix("^{}").unwrap_or(name);
            Some(GitRef {
                hash: hash.to_string(),
                name: clean.to_string(),
                ref_type: "tag",
            })
        } else {
            None
        };
        if let Some(item) = item {
            let key = format!("{}:{}", item.ref_type, item.name);
            if !seen.contains(&key) || peeled {
                if let Some(pos) = refs
                    .iter()
                    .position(|c| c.ref_type == item.ref_type && c.name == item.name)
                {
                    refs.remove(pos);
                }
                refs.push(item);
                seen.insert(key);
            }
        }
    }
    (head, refs)
}

fn attach_refs(commits: &mut [GitCommitNode], refs: Vec<GitRef>) {
    let mut by_hash: HashMap<String, usize> = HashMap::with_capacity(commits.len());
    for (idx, commit) in commits.iter().enumerate() {
        by_hash.insert(commit.hash.clone(), idx);
    }
    for r in refs {
        if let Some(&idx) = by_hash.get(&r.hash) {
            commits[idx].refs.push(r);
        }
    }
}

fn parse_commit_details(meta: &str, name_status: &str) -> Option<GitCommitDetails> {
    let fields: Vec<&str> = meta.split('\u{1f}').collect();
    if fields.len() < 7 {
        return None;
    }
    let date = fields[4].parse::<i64>().ok()?;
    let parents = if fields[1].is_empty() {
        Vec::new()
    } else {
        fields[1].split(' ').map(str::to_string).collect()
    };
    let body = fields[6..].join("\u{1f}").trim_end().to_string();
    Some(GitCommitDetails {
        hash: fields[0].to_string(),
        parents,
        author: fields[2].to_string(),
        email: fields[3].to_string(),
        date,
        committer: fields[5].to_string(),
        body,
        file_changes: parse_file_changes(name_status, None),
    })
}

/// The files `git diff-tree` lists after the commit's hash. A commit that
/// changes nothing has neither.
fn after_hash(output: &str) -> &str {
    output.split_once('\n').map_or("", |(_, files)| files)
}

/// Added and deleted lines by new path, `None` for a binary file.
fn parse_file_counts(num_stat: &str) -> HashMap<String, (Option<i64>, Option<i64>)> {
    let mut counts = HashMap::new();
    for line in num_stat.lines().filter(|l| !l.is_empty()) {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 3 {
            continue;
        }
        let path = new_path_of_count(parts[parts.len() - 1]);
        let additions = if parts[0] == "-" {
            None
        } else {
            parts[0].parse().ok()
        };
        let deletions = if parts[1] == "-" {
            None
        } else {
            parts[1].parse().ok()
        };
        counts.insert(path, (additions, deletions));
    }
    counts
}

/// Without `num_stat`, the lines of the changes are not counted.
fn parse_file_changes(name_status: &str, num_stat: Option<&str>) -> Vec<GitFileChange> {
    let counts = num_stat.map(parse_file_counts);
    let mut changes = Vec::new();
    for line in name_status.lines().filter(|l| !l.is_empty()) {
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 2 {
            continue;
        }
        let Some(change_type) = file_change_type(parts[0]) else {
            continue;
        };
        let old_file_path = parts[1].to_string();
        let new_file_path = if change_type == "R" && parts.len() > 2 {
            parts[2].to_string()
        } else {
            parts[1].to_string()
        };
        let counted = counts.as_ref().map(|counts| counts.get(&new_file_path).copied().unwrap_or((None, None)));
        changes.push(GitFileChange {
            old_file_path,
            new_file_path,
            change_type,
            additions: counted.map(|(additions, _)| additions),
            deletions: counted.map(|(_, deletions)| deletions),
        });
    }
    changes
}

fn new_path_of_count(field: &str) -> String {
    if let (Some(open), Some(close)) = (field.find('{'), field.find('}')) {
        if open < close {
            let inside = &field[open + 1..close];
            if let Some((_, new_part)) = inside.split_once(" => ") {
                return format!("{}{}{}", &field[..open], new_part, &field[close + 1..]);
            }
        }
    }
    if let Some((_, new_part)) = field.split_once(" => ") {
        return new_part.to_string();
    }
    field.to_string()
}

fn file_change_type(status: &str) -> Option<&'static str> {
    match status.chars().next()?.to_ascii_uppercase() {
        'A' => Some("A"),
        'M' => Some("M"),
        'D' => Some("D"),
        'R' => Some("R"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::working_tree_actions::run_action;

    #[test]
    fn answers_review_git_reads_on_real_repo() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().to_string_lossy().into_owned();
        let runner = GitRunner::new(2);
        let git = |args: &[&str]| {
            let res = runner.run_simple(
                &repo,
                args.iter().map(|s| (*s).into()).collect(),
                vec![
                    ("GIT_AUTHOR_NAME".into(), "Test User".into()),
                    ("GIT_AUTHOR_EMAIL".into(), "test@example.com".into()),
                    ("GIT_COMMITTER_NAME".into(), "Test User".into()),
                    ("GIT_COMMITTER_EMAIL".into(), "test@example.com".into()),
                ],
                10_000,
            );
            assert!(res.is_ok(), "git {:?} failed: {}", args, res.error_message());
            res.stdout_lossy().trim().to_string()
        };
        git(&["init", "-b", "main"]);
        git(&["config", "user.name", "Test User"]);
        std::fs::create_dir(dir.path().join("src")).unwrap();
        std::fs::write(dir.path().join("src/a.txt"), "a
").unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "base"]);
        let base = git(&["rev-parse", "HEAD"]);
        git(&["switch", "-c", "feature"]);
        std::fs::write(dir.path().join("b.txt"), "b
").unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "feature"]);
        let head = git(&["rev-parse", "HEAD"]);

        let backend = GitGraphBackend::new(runner.clone());
        let ask = |message: Value| backend.review_git(&repo, &message);

        let tree = ask(json!({ "op": "tree", "hash": head, "requestId": 7 }));
        assert_eq!(tree["paths"], json!(["b.txt", "src/a.txt"]));
        assert_eq!(tree["requestId"], json!(7));
        assert_eq!(ask(json!({ "op": "range", "base": "main", "head": "feature" }))["hashes"], json!([head]));
        assert_eq!(ask(json!({ "op": "resolve", "ref": "main" }))["hash"], json!(base));
        assert_eq!(ask(json!({ "op": "resolve", "ref": "missing" }))["hash"], Value::Null);
        assert_eq!(ask(json!({ "op": "mergeBase", "a": "main", "b": "feature" }))["hash"], json!(base));
        assert_eq!(ask(json!({ "op": "isAncestor", "ancestor": "feature", "descendant": "main" }))["result"], json!(false));
        assert_eq!(ask(json!({ "op": "isAncestor", "ancestor": "main", "descendant": "feature" }))["result"], json!(true));
        assert_eq!(ask(json!({ "op": "heads" }))["heads"]["feature"], json!(head));
        let files = ask(json!({ "op": "files", "base": base, "head": head }));
        assert_eq!(files["fileChanges"][0]["newFilePath"], json!("b.txt"));
        assert_eq!(ask(json!({ "op": "show", "hash": head, "path": "src/a.txt" }))["content"], json!("a
"));
        assert_eq!(ask(json!({ "op": "show", "hash": base, "path": "b.txt" }))["content"], Value::Null);
        assert!(ask(json!({ "op": "show", "hash": head, "path": "../x" }))["error"].is_string());
        assert_eq!(ask(json!({ "op": "author" }))["name"], json!("Test User"));
        assert!(ask(json!({ "op": "range", "base": "--output=x", "head": "main" }))["error"].is_string());
        assert!(ask(json!({ "op": "range", "base": "a..b", "head": "main" }))["error"].is_string());
    }

    #[test]
    fn lists_a_merge_against_its_first_parent() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().to_string_lossy().into_owned();
        let runner = GitRunner::new(2);
        let git = |args: &[&str]| {
            let args = args.iter().map(|arg| (*arg).to_string()).collect();
            let result = runner.run_simple(&repo, args, Vec::new(), 10_000);
            assert!(result.is_ok(), "{}", result.error_message());
            result.stdout_lossy().trim().to_string()
        };
        let commit = |file: &str| {
            std::fs::write(dir.path().join(file), "one\ntwo\n").unwrap();
            git(&["add", "."]);
            git(&["commit", "-m", file]);
        };
        git(&["init", "-b", "main"]);
        git(&["config", "user.name", "T"]);
        git(&["config", "user.email", "t@example.com"]);
        commit("base.txt");
        git(&["switch", "-c", "topic"]);
        commit("topic.txt");
        git(&["switch", "main"]);
        commit("main.txt");
        git(&["merge", "--no-ff", "--no-edit", "topic"]);
        let merge = git(&["rev-parse", "HEAD"]);

        let backend = GitGraphBackend::new(runner.clone());
        let details = backend.load_commit_details(&repo, &merge);
        let changes = &details["commitDetails"]["fileChanges"];
        assert_eq!(
            *changes,
            json!([{ "oldFilePath": "topic.txt", "newFilePath": "topic.txt", "type": "A" }])
        );
        assert_eq!(backend.load_commit_file_stats(&repo, &merge)["stats"], json!({ "topic.txt": [2, 0] }));
    }

    #[test]
    fn loads_commits_branches_details_working_tree_and_diffs_on_real_repo() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().to_string_lossy().into_owned();
        let runner = GitRunner::new(2);
        let git = |args: &[&str]| {
            let res = runner.run_simple(
                &repo,
                args.iter().map(|s| (*s).into()).collect(),
                vec![
                    ("GIT_AUTHOR_NAME".into(), "Test User".into()),
                    ("GIT_AUTHOR_EMAIL".into(), "test@example.com".into()),
                    ("GIT_COMMITTER_NAME".into(), "Test User".into()),
                    ("GIT_COMMITTER_EMAIL".into(), "test@example.com".into()),
                ],
                10_000,
            );
            assert!(res.is_ok(), "git {:?} failed: {}", args, res.error_message());
        };

        git(&["init", "-b", "main"]);
        git(&["config", "user.name", "Test User"]);
        git(&["config", "user.email", "test@example.com"]);
        std::fs::write(dir.path().join("hello.txt"), "hello\n").unwrap();
        git(&["add", "hello.txt"]);
        git(&["commit", "-m", "Initial commit"]);

        let backend = GitGraphBackend::new(runner.clone());

        let branches = backend.load_branches(&repo, true, false);
        assert_eq!(branches["isRepo"], true);
        assert_eq!(branches["head"], "main");
        assert_eq!(branches["branches"][0], "main");

        let commits = backend.load_commits(&repo, "", None, 100, true, false);
        assert_eq!(commits["commits"].as_array().unwrap().len(), 1);
        let hash = commits["commits"][0]["hash"].as_str().unwrap().to_string();
        assert_eq!(commits["commits"][0]["message"], "Initial commit");
        assert_eq!(commits["error"], Value::Null);

        let stats = backend.load_commit_stats(&repo, &json!(7), &[&hash, "--all"], false);
        assert_eq!(
            stats,
            json!({ "command": "commitStats", "requestId": 7, "stats": { &hash: [1, 0] } })
        );
        assert_eq!(backend.load_remote_tags(&repo)["tags"], Value::Null);

        let details = backend.load_commit_details(&repo, &hash);
        assert_eq!(details["commitDetails"]["hash"], hash);
        let file = json!({ "oldFilePath": "hello.txt", "newFilePath": "hello.txt", "type": "A" });
        assert_eq!(details["commitDetails"]["fileChanges"], json!([file]));
        let counted = backend.load_commit_file_stats(&repo, &hash);
        let stats = json!({ "hello.txt": [1, 0] });
        assert_eq!(counted, json!({ "command": "commitFileStats", "commitHash": hash, "stats": stats }));
        assert_eq!(backend.load_commit_file_stats(&repo, "--all")["stats"], Value::Null);

        // Modify working tree and stage/commit through working_tree_actions.
        std::fs::write(dir.path().join("hello.txt"), "hello\nworld\n").unwrap();
        let wt = backend.load_working_tree_changes(&repo);
        assert_eq!(wt["changes"].as_array().unwrap().len(), 1);
        assert_eq!(wt["changes"][0]["path"], "hello.txt");

        let diff = backend.load_full_diff(&repo, "*", "*", "hello.txt", "hello.txt", "M", Some(false));
        assert_eq!(diff["oldExists"], true);
        assert_eq!(diff["newExists"], true);
        assert!(diff["diff"].as_str().unwrap().contains("+world"));

        let staged = run_action(&runner, &repo, "stageFiles", &json!({ "files": ["hello.txt"] })).unwrap();
        assert_eq!(staged["status"], Value::Null);
        let committed = run_action(
            &runner,
            &repo,
            "commitChanges",
            &json!({ "message": "Second commit", "amend": false }),
        )
        .unwrap();
        assert_eq!(committed["status"], Value::Null);

        backend.invalidate(&repo);
        let after = backend.load_commits(&repo, "", None, 100, true, false);
        assert_eq!(after["commits"].as_array().unwrap().len(), 2);
        assert_eq!(after["commits"][0]["message"], "Second commit");
    }

    #[test]
    fn says_why_there_are_no_commits() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().to_string_lossy().into_owned();
        let runner = GitRunner::new(2);
        let git = |args: &[&str]| {
            let res = runner.run_simple(&repo, args.iter().map(|s| (*s).into()).collect(), vec![], 10_000);
            assert!(res.is_ok(), "git {:?} failed: {}", args, res.error_message());
        };
        git(&["init", "-b", "main"]);
        let backend = GitGraphBackend::new(runner.clone());
        assert_eq!(backend.load_commits(&repo, "main", None, 10, true, false)["error"], Value::Null);

        git(&["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "--allow-empty", "-m", "first"]);
        backend.invalidate(&repo);
        let failed = backend.load_commits(&repo, "gone", None, 10, true, false);
        assert!(failed["error"].as_str().unwrap().contains("gone"), "{failed}");
        assert_eq!(failed["commits"], json!([]));
    }

    #[test]
    fn downloads_the_files_of_a_partial_clone_only_when_asked() {
        let dir = tempfile::tempdir().unwrap();
        let runner = GitRunner::new(2);
        let git = |cwd: &Path, args: &[&str]| {
            let args = args.iter().map(|s| (*s).into()).collect();
            let res = runner.run_simple(cwd.to_string_lossy(), args, vec![], 10_000);
            assert!(res.is_ok(), "git failed: {}", res.error_message());
            res.stdout_lossy().trim().to_string()
        };
        let source = dir.path().join("source");
        std::fs::create_dir(&source).unwrap();
        git(&source, &["init", "-b", "main"]);
        git(&source, &["config", "uploadpack.allowFilter", "true"]);
        std::fs::write(source.join("a.txt"), "one\ntwo\n").unwrap();
        git(&source, &["add", "."]);
        git(&source, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-m", "first"]);
        std::fs::write(source.join("b.txt"), "three\n").unwrap();
        git(&source, &["add", "."]);
        git(&source, &["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-m", "second"]);
        let url = format!("file://{}", source.to_string_lossy().replace('\\', "/"));
        git(dir.path(), &["clone", "--filter=blob:none", "--no-checkout", &url, "partial"]);

        let partial = dir.path().join("partial");
        git(&partial, &["cat-file", "-e", "HEAD:b.txt"]);
        let partial = partial.to_string_lossy().into_owned();
        let backend = GitGraphBackend::new(runner.clone());
        let commits = backend.load_commits(&partial, "", None, 10, true, false);
        let second = commits["head"].as_str().unwrap();
        let first = git(&source, &["rev-parse", "HEAD^"]);
        let stats = |download| backend.load_commit_stats(&partial, &json!(1), &[second, &first], download)["stats"].clone();
        assert_eq!(stats(false), json!({ second: [1, 0] }));

        let away = dir.path().join("away");
        std::fs::rename(&source, &away).unwrap();
        assert_eq!(stats(true), json!({ second: [1, 0] }));
        std::fs::rename(&away, &source).unwrap();
        assert_eq!(stats(true), json!({ second: [1, 0], &first: [2, 0] }));
        assert_eq!(stats(false), json!({ second: [1, 0], &first: [2, 0] }));
    }

    #[test]
    fn an_edited_rename_is_one_row_on_either_side_of_the_index() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().to_string_lossy().into_owned();
        let runner = GitRunner::new(2);
        let git = |args: &[&str]| {
            let res = runner.run_simple(&repo, args.iter().map(|s| (*s).into()).collect(), vec![], 10_000);
            assert!(res.is_ok(), "git {:?} failed: {}", args, res.error_message());
        };
        let act = |command: &str, message: Value| {
            let done = run_action(&runner, &repo, command, &message).unwrap();
            assert_eq!(done["status"], Value::Null, "{command}");
        };
        git(&["init", "-b", "main"]);
        git(&["config", "user.name", "Test User"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "core.autocrlf", "false"]);
        let body: String = (1..30).map(|n| format!("line {n}\n")).collect();
        std::fs::write(dir.path().join("old.txt"), &body).unwrap();
        std::fs::write(dir.path().join("kept.txt"), "kept\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "Initial commit"]);
        let backend = GitGraphBackend::new(runner.clone());

        std::fs::remove_file(dir.path().join("old.txt")).unwrap();
        std::fs::write(dir.path().join("new [1].txt"), format!("{body}edited\n")).unwrap();
        std::fs::write(dir.path().join("other.txt"), "unrelated\n").unwrap();
        std::fs::write(dir.path().join("kept.txt"), "kept\nmore\n").unwrap();
        let index = std::fs::read(dir.path().join(".git/index")).unwrap();
        let changes = backend.load_working_tree_changes(&repo)["changes"].clone();
        let rows: Vec<_> = changes
            .as_array()
            .unwrap()
            .iter()
            .map(|c| (c["path"].as_str().unwrap(), c["status"].as_str().unwrap()))
            .collect();
        assert_eq!(rows, [("kept.txt", "M"), ("new [1].txt", "R"), ("other.txt", "U")]);
        assert_eq!(changes[1]["oldPath"], "old.txt");
        assert_eq!(changes[1]["additions"], 1);
        assert_eq!(index, std::fs::read(dir.path().join(".git/index")).unwrap());

        let diff = backend.load_full_diff(&repo, "*", "*", "old.txt", "new [1].txt", "R", Some(false));
        assert!(diff["diff"].as_str().unwrap().contains("+edited"));
        assert!(!diff["diff"].as_str().unwrap().contains("-line 1\n"));

        act("stageFiles", json!({ "files": ["old.txt", "new [1].txt"] }));
        std::fs::write(dir.path().join("new [1].txt"), format!("{body}edited\nagain\n")).unwrap();
        let changes = backend.load_working_tree_changes(&repo)["changes"].clone();
        let renamed: Vec<_> = changes
            .as_array()
            .unwrap()
            .iter()
            .filter(|c| c["path"] == "new [1].txt")
            .collect();
        assert_eq!(renamed.len(), 1);
        assert_eq!(renamed[0]["editedSinceStaged"], true);
        assert_eq!(renamed[0]["additions"], 2);
        let diff = backend.load_full_diff(&repo, "*", "*", "old.txt", "new [1].txt", "R", None);
        assert!(diff["diff"].as_str().unwrap().contains("+again"));
        assert_eq!(diff["oldContent"], body);

        act("unstageFiles", json!({ "files": ["old.txt", "new [1].txt"] }));
        act(
            "discardFiles",
            json!({ "files": ["new [1].txt"], "untracked": true, "renamedFrom": "old.txt" }),
        );
        assert!(dir.path().join("old.txt").exists());
        assert!(!dir.path().join("new [1].txt").exists());
    }
}
