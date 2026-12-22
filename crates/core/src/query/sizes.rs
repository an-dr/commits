//! How many lines commits add and delete.

use std::collections::{BTreeSet, HashMap};

use serde::Deserialize;
use serde_json::{json, Value};

use super::is_hash;
use crate::system::{GitCommand, System};

/// The files of two screens of commits, over a slow connection.
const DOWNLOAD_TIMEOUT_MS: u32 = 300_000;
/// Keeps a command line within what Windows takes.
const MAX_COMMITS: usize = 200;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitStats {
    request_id: Value,
    hashes: Vec<String>,
    /// Downloads the files a partial clone left out.
    #[serde(default)]
    download: bool,
}

/// A commit is left out when a partial clone does not have its files and they
/// are not, or cannot be, downloaded.
pub async fn commit_stats(system: System, asked: CommitStats) -> Value {
    let mut commits: Vec<&str> = asked.hashes.iter().map(String::as_str).filter(|hash| is_hash(hash)).collect();
    commits.truncate(MAX_COMMITS);
    if !commits.is_empty() {
        let partial = system.git(GitCommand::read(&["config", "--get-regexp", r"^remote\..*\.promisor$"])).await;
        if let Ok(config) = partial.text() {
            let remote = config.lines().find_map(|line| Some(line.strip_prefix("remote.")?.rsplit_once(".promisor ")?.0));
            retain_complete(&system, &mut commits, remote.filter(|_| asked.download)).await;
        }
    }
    let listing = if commits.is_empty() { String::new() } else { log(&system, &["--numstat"], &commits).await };
    json!({ "requestId": asked.request_id, "stats": parse_sizes(&listing) })
}

/// Keeps the commits whose files are all here. Git waits for seconds at the
/// first missing one, so it is never to look for one. With `download_from`,
/// the missing files are downloaded from that remote first.
async fn retain_complete(system: &System, commits: &mut Vec<&str>, download_from: Option<&str>) {
    let listing = log(system, &["--raw", "--no-abbrev", "--no-renames"], commits).await;
    let files = parse_contents(&listing);
    let all: BTreeSet<&str> = files.values().flatten().copied().collect();
    let mut missing = missing_files(system, &all).await;
    if let Some(remote) = download_from.filter(|_| !missing.is_empty()) {
        // What did not arrive is still missing, whatever the download says.
        system.git(download(remote, &missing)).await;
        missing = missing_files(system, &all).await;
    }
    commits.retain(|hash| files.get(hash).is_some_and(|ids| ids.iter().all(|id| !missing.contains(*id))));
}

async fn missing_files(system: &System, ids: &BTreeSet<&str>) -> BTreeSet<String> {
    let input = ids.iter().flat_map(|id| [*id, "\n"]).collect();
    let check = GitCommand { input, ..GitCommand::read(&["cat-file", "--batch-check"]).without_downloads() };
    if let Ok(listing) = system.git(check).await.text() {
        return listing.lines().filter_map(|line| Some(line.strip_suffix(" missing")?.to_string())).collect();
    }
    // Git before 2.44 stops at the first missing file instead of naming it, so
    // ask instead for every object that is here. If that fails too, nothing is
    // known to be here, and nothing is counted.
    let all = GitCommand::read(&["cat-file", "--batch-check=%(objectname)", "--batch-all-objects"]);
    let listing = system.git(all.without_downloads()).await.text_or_empty();
    let here: BTreeSet<&str> = listing.lines().collect();
    ids.difference(&here).map(|id| id.to_string()).collect()
}

/// Downloads files by object id in one go, with the command Git runs itself for
/// a missing file. Git on its own would connect to the remote once per commit.
fn download(remote: &str, ids: &BTreeSet<String>) -> GitCommand {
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
    let mut command = GitCommand::read(&args).within(DOWNLOAD_TIMEOUT_MS);
    command.input = ids.iter().flat_map(|id| [id.as_str(), "\n"]).collect();
    command.env.insert("GIT_TERMINAL_PROMPT".into(), "0".into());
    command
}

async fn log(system: &System, format: &[&str], commits: &[&str]) -> String {
    let args = ["log", "--no-walk=unsorted", "--no-show-signature", "--format=%x1e%H"];
    system.git(GitCommand::read(&[&args[..], format, commits].concat()).without_downloads()).await.text_or_empty()
}

/// The content each commit of a `--raw` listing changes, before and after, by object id.
fn parse_contents(listing: &str) -> HashMap<&str, Vec<&str>> {
    let mut commits = HashMap::new();
    for record in listing.split('\u{1e}').skip(1) {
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

fn parse_sizes(listing: &str) -> HashMap<&str, (u64, u64)> {
    let size = |record| {
        let mut lines = str::lines(record);
        let hash = lines.next()?;
        // A binary file has "-" for both, which is no number.
        let counts = lines.filter_map(|line| {
            let mut columns = line.split('\t').map_while(|column| column.parse::<u64>().ok());
            Some((columns.next()?, columns.next()?))
        });
        Some((hash, counts.fold((0, 0), |sum, count| (sum.0 + count.0, sum.1 + count.1))))
    };
    listing.split('\u{1e}').skip(1).filter_map(size).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::query::testing::ask;

    #[test]
    fn sizes_leave_binary_files_out() {
        let sizes = parse_sizes("\x1eaaaa\n\n1\t2\tf\n-\t-\timage\n3\t0\tg\n\x1ebbbb\n");
        assert_eq!(sizes, HashMap::from([("aaaa", (4, 2)), ("bbbb", (0, 0))]));
    }

    #[test]
    fn a_partial_clone_leaves_out_commits_with_missing_files() {
        let log = "log --no-walk=unsorted --no-show-signature --format=%x1e%H";
        let raw = format!("{log} --raw --no-abbrev --no-renames aaaa bbbb");
        let count = format!("{log} --numstat bbbb");
        let git = [
            (r"config --get-regexp ^remote\..*\.promisor$", "remote.my.fork.promisor true\n"),
            (raw.as_str(), "\x1eaaaa\n\n:000000 100644 000 11 A\tf\n\x1ebbbb\n\n:160000 100644 33 22 M\tg\n"),
            // Without `--batch-check`: Git before 2.44.
            ("cat-file --batch-check=%(objectname) --batch-all-objects", "22\n44\n"),
            (count.as_str(), "\x1ebbbb\n\n5\t0\tg\n"),
        ];
        let message = |download| json!({ "command": "commitStats", "requestId": 7, "hashes": ["aaaa", "bbbb", "--all"], "download": download });
        let (reply, commands) = ask(message(false), Default::default(), &git, &[]);
        assert_eq!(reply, json!({ "command": "commitStats", "requestId": 7, "stats": { "bbbb": [5, 0] } }));
        assert!(commands.iter().skip(1).all(|command| command.env["GIT_NO_LAZY_FETCH"] == "1"));

        let (_, commands) = ask(message(true), Default::default(), &git, &[]);
        let fetch = commands.iter().find(|command| command.args.contains(&"fetch".to_string())).unwrap();
        assert_eq!((fetch.args[3].as_str(), fetch.input.as_str()), ("my.fork", "11\n"));
    }
}
