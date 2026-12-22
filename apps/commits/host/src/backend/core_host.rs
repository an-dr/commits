//! Carries out what the shared core asks for: Git commands and file access.

use std::path::Path;
use std::thread;

use commits_core::operation::Operation;
use commits_core::system::{Answer, GitCommand, GitOutput, Request};
use commits_core::task::Step;
use commits_git::{GitRunner, STATUS_OK};
use commits_os::repository_files;
use serde_json::Value;
use tempfile::TempDir;

use super::output_cache::OutputCache;

/// Runs an operation of the core to its end on this thread. Requests the core
/// makes together run at the same time, as far as the runner allows.
pub fn run_operation(runner: &GitRunner, repo: &str, operation: Operation) -> Value {
    run(Host { runner, cache: None, repo }, operation)
}

/// The same, with Git's reusable output taken from the cache where it is there.
/// The caller invalidates the cache when the repository changes.
pub fn run_cached_operation(runner: &GitRunner, cache: &OutputCache, repo: &str, operation: Operation) -> Value {
    run(Host { runner, cache: Some(cache), repo }, operation)
}

#[derive(Clone, Copy)]
struct Host<'a> {
    runner: &'a GitRunner,
    cache: Option<&'a OutputCache>,
    repo: &'a str,
}

fn run(host: Host, operation: Operation) -> Value {
    let mut task = operation.start();
    let mut answers = Vec::new();
    // Deleted with everything in it when the operation ends.
    let mut copies: Vec<TempDir> = Vec::new();
    loop {
        let requests = match task.resume(answers) {
            Step::Done(reply) => return reply,
            Step::Requests(requests) => requests,
        };
        answers = thread::scope(|scope| {
            let running: Vec<_> = requests
                .into_iter()
                .map(|(id, request)| (id, scope.spawn(move || carry_out(host, request))))
                .collect();
            running
                .into_iter()
                .map(|(id, thread)| {
                    let (answer, copy) = thread.join().expect("a request that does not panic");
                    copies.extend(copy);
                    (id, answer)
                })
                .collect()
        });
    }
}

fn carry_out(host: Host, request: Request) -> (Answer, Option<TempDir>) {
    let repo = Path::new(host.repo);
    match request {
        Request::Git(command) => (Answer::Git(run_reusable_git(host, command)), None),
        Request::CopyIndex { git_dir } => {
            let copy = copy_index(Path::new(&git_dir)).ok();
            let path = copy.as_ref().map(|(_, path)| path.clone());
            (Answer::CopyIndex { path }, copy.map(|(folder, _)| folder))
        }
        Request::FilesExist { paths } => {
            let exist = paths.iter().map(|path| repo.join(path).exists()).collect();
            (Answer::FilesExist { exist }, None)
        }
        Request::ReadFile { path, max_bytes } => {
            (Answer::ReadFile { text: repository_files::read(repo, &path, max_bytes) }, None)
        }
        Request::ReadGitFiles { paths } => {
            let read = |path| Some(String::from_utf8_lossy(&std::fs::read(repo.join(path)).ok()?).into_owned());
            (Answer::ReadGitFiles { texts: paths.iter().map(read).collect() }, None)
        }
        Request::ListFolder { path } => {
            let (names, error) = match repository_files::list(repo, &path) {
                Ok(names) => (names, None),
                Err(error) => (Vec::new(), Some(error)),
            };
            (Answer::ListFolder { names, error }, None)
        }
        Request::WriteFile { path, text } => {
            (Answer::WriteFile { error: repository_files::write(repo, &path, &text).err() }, None)
        }
        Request::MoveFile { from, to } => {
            (Answer::MoveFile { error: repository_files::move_to(repo, &from, &to).err() }, None)
        }
        Request::Delete { path } => (Answer::Delete { error: repository_files::delete(repo, &path).err() }, None),
    }
}

/// Runs the command unless the cache has its output.
fn run_reusable_git(host: Host, command: GitCommand) -> GitOutput {
    let Some(cache) = host.cache.filter(|_| command.reusable) else {
        return run_git(host.runner, host.repo, command);
    };
    let args = command.args.clone();
    let run = || {
        let output = run_git(host.runner, host.repo, command);
        if output.failure.is_none() && output.exit_code == 0 { Ok(output.stdout) } else { Err(output) }
    };
    match cache.get_or_run(host.repo, &args, run) {
        Ok(stdout) => GitOutput { stdout, ..Default::default() },
        Err(failed) => failed,
    }
}

/// `credentials` changes nothing here: every command gets the app's password prompt.
fn run_git(runner: &GitRunner, repo: &str, command: GitCommand) -> GitOutput {
    let env = command.env.into_iter().collect();
    let result = runner.run_with_input(repo, command.args, env, command.timeout_ms, command.input.into_bytes());
    GitOutput {
        exit_code: result.exit_code,
        stdout: result.stdout_lossy(),
        stderr: result.stderr_lossy(),
        failure: (result.status != STATUS_OK).then(|| result.error_message()),
    }
}

fn copy_index(git_dir: &Path) -> std::io::Result<(TempDir, String)> {
    let folder = tempfile::Builder::new().prefix("commits-index-").tempdir()?;
    let copy = folder.path().join("index");
    std::fs::copy(git_dir.join("index"), &copy)?;
    Ok((folder, copy.to_string_lossy().into_owned()))
}
