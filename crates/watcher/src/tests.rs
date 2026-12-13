use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use tempfile::tempdir;

use crate::{
    is_interesting, is_metadata_lock, resolve_metadata_paths, RepoWatcher, WatchEvent, WatchKind,
};

#[test]
fn resolves_directory_git_metadata() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    assert_eq!(
        resolve_metadata_paths(temp.path()).unwrap(),
        vec![fs::canonicalize(temp.path().join(".git")).unwrap()]
    );
}

#[test]
fn resolves_linked_gitdir_and_commondir() {
    let temp = tempdir().unwrap();
    let worktree = temp.path().join("worktree");
    let git_dir = temp.path().join("meta/worktrees/one");
    fs::create_dir_all(&worktree).unwrap();
    fs::create_dir_all(&git_dir).unwrap();
    fs::write(worktree.join(".git"), "gitdir: ../meta/worktrees/one\n").unwrap();
    fs::write(git_dir.join("commondir"), "../..\n").unwrap();
    assert_eq!(
        resolve_metadata_paths(&worktree).unwrap(),
        vec![
            fs::canonicalize(git_dir).unwrap(),
            fs::canonicalize(temp.path().join("meta")).unwrap()
        ]
    );
}

#[test]
fn rejects_an_invalid_git_file() {
    let temp = tempdir().unwrap();
    fs::write(temp.path().join(".git"), "not a pointer").unwrap();
    assert!(resolve_metadata_paths(temp.path()).is_err());
}

#[test]
fn build_output_and_git_objects_are_not_worth_reporting() {
    assert!(!is_interesting(Path::new("C:/repo/target/debug/app.exe")));
    assert!(!is_interesting(Path::new(
        "C:/repo/node_modules/pkg/index.js"
    )));
    assert!(!is_interesting(Path::new("C:/repo/dist/app/commits.exe")));
    assert!(!is_interesting(Path::new("C:/repo/.git/objects/ab/cdef")));
    assert!(!is_interesting(Path::new("C:/repo/.git/lfs/objects/x")));
}

#[test]
fn source_and_refs_are_worth_reporting() {
    assert!(is_interesting(Path::new("C:/repo/src/main.rs")));
    assert!(is_interesting(Path::new("C:/repo/.git/HEAD")));
    assert!(is_interesting(Path::new("C:/repo/.git/refs/heads/main")));
    assert!(is_interesting(Path::new("C:/repo/src/objects/model.rs")));
}

#[test]
fn access_only_events_do_not_trigger_a_refresh() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let file = temp.path().join("file.txt");
    fs::write(&file, "contents").unwrap();
    let (events, _watcher) = start_watching(temp.path(), 17);
    assert_eq!(fs::read_to_string(file).unwrap(), "contents");
    assert!(collect_for(&events, Duration::from_millis(450)).is_empty());
}

#[test]
fn metadata_locks_do_not_trigger_a_refresh() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let (events, _watcher) = start_watching(temp.path(), 18);
    let lock = temp.path().join(".git/index.lock");
    fs::write(&lock, "lock").unwrap();
    fs::remove_file(lock).unwrap();
    let seen = collect_for(&events, Duration::from_millis(500));
    assert!(
        seen.is_empty(),
        "metadata locks caused refreshes: {seen:?}"
    );
}

#[cfg(windows)]
#[test]
fn metadata_locks_with_different_path_casing_do_not_trigger_a_refresh() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let repository = temp.path().to_string_lossy().to_lowercase();
    let (events, _watcher) = start_watching(Path::new(&repository), 19);
    let lock = temp.path().join(".git/index.lock");
    fs::write(&lock, "lock").unwrap();
    fs::remove_file(lock).unwrap();
    let seen = collect_for(&events, Duration::from_millis(500));
    assert!(
        seen.is_empty(),
        "metadata locks caused refreshes: {seen:?}"
    );
}

#[cfg(windows)]
#[test]
fn metadata_locks_through_a_junction_do_not_trigger_a_refresh() {
    let temp = tempdir().unwrap();
    let repository = temp.path().join("repository");
    fs::create_dir_all(repository.join(".git")).unwrap();
    let alias = temp.path().join("alias");
    let junction = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&alias)
        .arg(&repository)
        .output()
        .unwrap();
    assert!(junction.status.success(), "{junction:?}");
    let (events, _watcher) = start_watching(&alias, 20);
    let lock = alias.join(".git/index.lock");
    fs::write(&lock, "lock").unwrap();
    fs::remove_file(lock).unwrap();
    let seen = collect_for(&events, Duration::from_millis(500));
    assert!(
        seen.is_empty(),
        "metadata locks caused refreshes: {seen:?}"
    );
}

#[test]
fn a_burst_of_writes_is_reported_once() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let (events, _watcher) = start_watching(temp.path(), 7);

    fs::write(temp.path().join("work.txt"), "changed").unwrap();
    fs::write(temp.path().join(".git/index"), "x").unwrap();
    fs::write(temp.path().join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
    fs::write(temp.path().join(".git/COMMIT_EDITMSG"), "message").unwrap();

    let seen = collect_for(&events, Duration::from_millis(1_200));
    assert_eq!(
        seen.iter().filter(|kind| **kind == WatchKind::Full).count(),
        1,
        "expected one coalesced full refresh, got {seen:?}"
    );
}

#[test]
fn a_worktree_change_alone_asks_only_for_a_lightweight_refresh() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let (events, _watcher) = start_watching(temp.path(), 8);

    fs::write(temp.path().join("work.txt"), "changed").unwrap();

    let seen = collect_until(&events, Duration::from_secs(5), |kinds| {
        kinds.contains(&WatchKind::Lightweight) || kinds.contains(&WatchKind::Full)
    });
    assert!(seen.contains(&WatchKind::Lightweight));
    assert!(!seen.contains(&WatchKind::Full));
}

#[test]
fn a_build_writing_into_target_is_never_reported() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    fs::create_dir(temp.path().join("target")).unwrap();
    let (events, _watcher) = start_watching(temp.path(), 9);

    for i in 0..50 {
        fs::write(temp.path().join(format!("target/artifact{i}.o")), "bytes").unwrap();
    }

    let seen = collect_for(&events, Duration::from_millis(800));
    assert!(
        seen.is_empty(),
        "build churn reached the app: {seen:?}"
    );
}

fn start_watching(
    repository: &Path,
    request_id: u32,
) -> (Arc<Mutex<Vec<WatchKind>>>, RepoWatcher) {
    let watcher = RepoWatcher::new();
    let kinds = Arc::new(Mutex::new(Vec::<WatchKind>::new()));
    let output = kinds.clone();
    watcher
        .start(
            request_id,
            repository.to_string_lossy().into_owned(),
            Arc::new(move |event: WatchEvent| {
                output.lock().unwrap().push(event.kind);
            }),
        )
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while !watcher.is_watching(request_id) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(watcher.is_watching(request_id), "the watch never started");
    (kinds, watcher)
}

fn collect_for(kinds: &Arc<Mutex<Vec<WatchKind>>>, window: Duration) -> Vec<WatchKind> {
    collect_until(kinds, window, |_| false)
}

fn collect_until(
    kinds: &Arc<Mutex<Vec<WatchKind>>>,
    timeout: Duration,
    done: impl Fn(&[WatchKind]) -> bool,
) -> Vec<WatchKind> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
        let events = kinds.lock().unwrap();
        if done(&events) {
            return events.clone();
        }
    }
    kinds.lock().unwrap().clone()
}

#[test]
fn a_git_lock_is_a_command_running_not_a_repository_change() {
    assert!(is_metadata_lock(Path::new("C:/repo/.git/index.lock")));
    assert!(is_metadata_lock(Path::new(
        "C:/repo/.git/modules/vendor/bones/index.lock"
    )));
    assert!(is_metadata_lock(Path::new(
        "C:/repo/.git/refs/heads/main.lock"
    )));
    assert!(!is_metadata_lock(Path::new("C:/repo/.git/index")));
    assert!(!is_metadata_lock(Path::new("C:/repo/.git/HEAD")));
}

#[test]
fn a_lock_in_the_working_tree_is_still_an_edit() {
    let temp = tempdir().unwrap();
    let repository = temp.path();
    fs::create_dir(repository.join(".git")).unwrap();
    let roots = resolve_metadata_paths(repository).unwrap();

    let cargo_lock = repository.join("Cargo.lock");
    let index_lock = roots[0].join("index.lock");

    assert!(!roots.iter().any(|root| cargo_lock.starts_with(root)));
    assert!(roots.iter().any(|root| index_lock.starts_with(root)));
    assert!(is_metadata_lock(&cargo_lock) && is_metadata_lock(&index_lock));
}

#[test]
fn a_watch_request_returns_before_the_tree_is_registered() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    for index in 0..300 {
        fs::create_dir_all(temp.path().join(format!("tree/{index}/nested"))).unwrap();
    }
    let watcher = RepoWatcher::new();
    let started = Instant::now();
    watcher
        .start(
            11,
            temp.path().to_string_lossy().into_owned(),
            Arc::new(|_| {}),
        )
        .unwrap();
    let handled = started.elapsed();

    assert!(
        handled < Duration::from_millis(100),
        "start blocked for {handled:?}"
    );
    let deadline = Instant::now() + Duration::from_secs(10);
    while !watcher.is_watching(11) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(watcher.is_watching(11), "the watch never became live");
}

#[test]
fn stopping_a_watch_that_is_still_registering_installs_nothing() {
    let temp = tempdir().unwrap();
    fs::create_dir(temp.path().join(".git")).unwrap();
    let watcher = RepoWatcher::new();
    watcher
        .start(
            12,
            temp.path().to_string_lossy().into_owned(),
            Arc::new(|_| {}),
        )
        .unwrap();
    watcher.stop(12);

    std::thread::sleep(Duration::from_millis(300));
    assert!(
        !watcher.is_watching(12),
        "a stopped watch was installed anyway"
    );
}
