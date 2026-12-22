//! Carries out what the shared core asks for: Git commands and file access.

use std::path::Path;
use std::thread;

use commits_core::operation::Operation;
use commits_core::system::{Answer, GitCommand, GitOutput, Request};
use commits_core::task::Step;
use commits_git::{GitRunner, STATUS_OK};
use serde_json::Value;
use tempfile::TempDir;

/// Runs an operation of the core to its end on this thread. Requests the core
/// makes together run at the same time, as far as the runner allows.
pub fn run_operation(runner: &GitRunner, repo: &str, operation: Operation) -> Value {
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
                .map(|(id, request)| (id, scope.spawn(move || carry_out(runner, repo, request))))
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

fn carry_out(runner: &GitRunner, repo: &str, request: Request) -> (Answer, Option<TempDir>) {
    match request {
        Request::Git(command) => (Answer::Git(run_git(runner, repo, command)), None),
        Request::CopyIndex { git_dir } => {
            let copy = copy_index(Path::new(&git_dir)).ok();
            let path = copy.as_ref().map(|(_, path)| path.clone());
            (Answer::CopyIndex { path }, copy.map(|(folder, _)| folder))
        }
        Request::FilesExist { paths } => {
            let exist = paths.iter().map(|path| Path::new(repo).join(path).exists()).collect();
            (Answer::FilesExist { exist }, None)
        }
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
