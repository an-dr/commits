use std::sync::atomic::AtomicBool;
use std::sync::Arc;

use bones_kernel::logging::Logger;

mod limiter;
pub mod process_runner;

pub use process_runner::{Cancellation, ProcessRunner};

/// Status codes returned in [`GitResult::status`].
pub const STATUS_OK: u8 = 0;
pub const STATUS_CANCELLED: u8 = 1;
pub const STATUS_ERROR: u8 = 2;
pub const STATUS_TIMED_OUT: u8 = 3;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitRun {
    pub request_id: u32,
    pub cwd: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub timeout_ms: u32,
    /// What the command reads from its standard input.
    pub input: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitResult {
    pub request_id: u32,
    pub status: u8,
    pub exit_code: i32,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

impl GitResult {
    pub fn is_ok(&self) -> bool {
        self.status == STATUS_OK && self.exit_code == 0
    }

    pub fn stdout_lossy(&self) -> String {
        String::from_utf8_lossy(&self.stdout).into_owned()
    }

    pub fn stderr_lossy(&self) -> String {
        String::from_utf8_lossy(&self.stderr).into_owned()
    }

    /// Human-readable error message when a Git command fails, times out, or is cancelled.
    pub fn error_message(&self) -> String {
        if self.status == STATUS_TIMED_OUT {
            return String::from("Git command timed out.");
        }
        if self.status == STATUS_CANCELLED {
            return String::from("Git command was cancelled.");
        }
        let stderr = self.stderr_lossy();
        let trimmed = stderr.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
        let stdout = self.stdout_lossy();
        let trimmed_out = stdout.trim();
        if !trimmed_out.is_empty() {
            return trimmed_out.to_string();
        }
        format!("Git exited with code {}.", self.exit_code)
    }
}

/// Bounded Git process runner with optional structured logging.
#[derive(Clone)]
pub struct GitRunner {
    runner: Arc<ProcessRunner>,
    logger: Option<Logger>,
}

impl GitRunner {
    pub fn new(concurrency: usize) -> Self {
        Self {
            runner: Arc::new(ProcessRunner::git(concurrency)),
            logger: None,
        }
    }

    pub fn with_logger(mut self, logger: Logger) -> Self {
        self.logger = Some(logger);
        self
    }

    pub fn run(&self, request: &GitRun, cancelled: &AtomicBool) -> GitResult {
        if let Some(logger) = &self.logger {
            logger.info(
                "git",
                &format!(
                    "#{} run: git {} (in {})",
                    request.request_id,
                    request.args.join(" "),
                    request.cwd
                ),
            );
        }
        let started = std::time::Instant::now();
        let result = self.runner.run(request, cancelled);
        if let Some(logger) = &self.logger {
            let elapsed = started.elapsed().as_millis();
            let summary = format!(
                "#{} done: exit {} in {elapsed}ms ({} bytes out)",
                request.request_id,
                result.exit_code,
                result.stdout.len()
            );
            if result.is_ok() {
                logger.info("git", &summary);
            } else {
                logger.error(
                    "git",
                    &format!(
                        "{summary}: {}",
                        String::from_utf8_lossy(&result.stderr)
                            .lines()
                            .next()
                            .unwrap_or("no stderr")
                    ),
                );
            }
        }
        result
    }

    pub fn run_simple(
        &self,
        cwd: impl Into<String>,
        args: Vec<String>,
        env: Vec<(String, String)>,
        timeout_ms: u32,
    ) -> GitResult {
        self.run_with_input(cwd, args, env, timeout_ms, Vec::new())
    }

    pub fn run_with_input(
        &self,
        cwd: impl Into<String>,
        args: Vec<String>,
        env: Vec<(String, String)>,
        timeout_ms: u32,
        input: Vec<u8>,
    ) -> GitResult {
        let request = GitRun {
            request_id: 0,
            cwd: cwd.into(),
            args,
            env,
            timeout_ms,
            input,
        };
        self.run(&request, &AtomicBool::new(false))
    }
}

impl Default for GitRunner {
    /// Enough for what opening a repository reads at once, beside a slow network request.
    fn default() -> Self {
        Self::new(8)
    }
}

#[cfg(test)]
mod process_runner_tests;
