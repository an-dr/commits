import { spawn } from "node:child_process";

import type { SimpleGit } from "simple-git";
import { simpleGit } from "simple-git";

export type GitClient = ReturnType<typeof gitClientFactory>;
export type GitInstance = GitClient["getInstance"];

/**
 * Editor, pager and prompt variables are not inherited: Git needs no editor or
 * pager without a terminal, and simple-git refuses environments carrying them.
 */
const EXCLUDED_ENV_KEYS = new Set([
  "EDITOR",
  "GIT_EDITOR",
  "VISUAL",
  "PAGER",
  "GIT_PAGER",
  "GIT_ASKPASS",
  "SSH_ASKPASS"
]);

/**
 * The environment every Git process runs with: the host's, minus the variables
 * above, with `GIT_OPTIONAL_LOCKS=0`.
 *
 * Read commands such as `git status` otherwise rewrite the index to refresh
 * its cached file stats, holding `index.lock` while they do; with views
 * polling the working tree, that lock is often held when the user commits from
 * another tool, which then fails. Git takes the locks a write needs either way,
 * so this only stops reads from locking. VS Code's own Git extension does the
 * same.
 */
export function gitEnvironment(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !EXCLUDED_ENV_KEYS.has(key)) {
      env[key] = value;
    }
  }
  return { ...env, GIT_OPTIONAL_LOCKS: "0", ...extra };
}

/**
 * A simple-git instance on `gitEnvironment()`.
 *
 * Passing an environment makes simple-git vet it, and it rejects the
 * `GIT_CONFIG_COUNT` family, `GIT_CONFIG_SYSTEM`, `GIT_TEMPLATE_DIR` and
 * `core.fsmonitor` that editor wrappers launch the host with. They come from
 * the host process, never from a repository, so they are let through as Git
 * would have seen them without an explicit environment.
 */
export function createGit(
  baseDir: string,
  gitPath: string,
  extra: Readonly<Record<string, string>> = {}
): SimpleGit {
  return simpleGit({
    baseDir,
    binary: gitPath,
    maxConcurrentProcesses: 6,
    trimmed: false,
    unsafe: {
      allowUnsafeConfigEnvCount: true,
      allowUnsafeConfigPaths: true,
      allowUnsafeFsMonitor: true,
      allowUnsafeTemplateDir: true
    }
  }).env(gitEnvironment(extra));
}

export function gitClientFactory(repoPath: string, gitPath: string) {
  let git: SimpleGit = createGit(repoPath, gitPath);

  return {
    getInstance: (): SimpleGit => git,
    /** A separate instance on the same repository, with extra environment variables. */
    withEnv: (extra: Readonly<Record<string, string>>): SimpleGit =>
      createGit(repoPath, gitPath, extra),
    /** Runs a command that reads `input`, which simple-git cannot give it, and returns its output. */
    pipe: (args: readonly string[], input: string, extra: Readonly<Record<string, string>> = {}) =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(gitPath, args, { cwd: repoPath, env: gitEnvironment(extra) });
        let output = "";
        child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
        // Unread output would stop Git once the pipe is full.
        child.stderr.resume();
        child.on("error", reject);
        child.on("close", (code) =>
          code === 0 ? resolve(output) : reject(new Error(`git ${args[0]} exited with ${code}`))
        );
        // Git may end before it read everything; its exit code says how it went.
        child.stdin.on("error", () => {});
        child.stdin.end(input);
      }),
    setRepo(newRepoPath: string) {
      repoPath = newRepoPath;
      git = createGit(repoPath, gitPath);
    },
    setGitPath(newGitPath: string) {
      gitPath = newGitPath;
      git = createGit(repoPath, gitPath);
    }
  };
}