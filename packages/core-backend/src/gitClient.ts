import { spawn } from "node:child_process";

import type { SimpleGit } from "simple-git";
import { simpleGit } from "simple-git";

/** One Git command of the shared core. `crates/core/src/system.rs` */
export interface GitCommand {
  args: readonly string[];
  input: string;
  env: Readonly<Record<string, string>>;
  /** The command may ask for a password, so it gets the prompt helper. */
  credentials?: boolean;
  /** No limit when left out. */
  timeoutMs?: number;
}

/** How a Git command ended. `failure` says why it did not run to its end. */
export interface GitOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  failure: string | null;
}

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

/** What answers Git's questions for a password, as environment variables. */
export type AskpassEnvironment = () => Readonly<Record<string, string>>;

/**
 * Git takes the message it prepared instead of opening an editor, which this
 * host does not have: it would fail, or wait for a user who sees nothing.
 */
const NO_EDITOR = { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" } as const;

/** The helpers the host itself was started with, then its own prompt. */
function credentialEnvironment(askpass: AskpassEnvironment): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of ["GIT_ASKPASS", "SSH_ASKPASS"]) {
    const value = process.env[name];
    if (value !== undefined) {
      env[name] = value;
    }
  }
  return { ...env, ...askpass() };
}

/** Runs one command and always answers, whatever happens to it. */
function runGit(
  repoPath: string,
  gitPath: string,
  command: GitCommand,
  askpass: AskpassEnvironment = () => ({})
): Promise<GitOutput> {
  return new Promise((resolve) => {
    const child = spawn(gitPath, command.args, {
      cwd: repoPath,
      env: gitEnvironment({
        ...NO_EDITOR,
        ...(command.credentials ? credentialEnvironment(askpass) : {}),
        ...command.env
      }),
      windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    let failure: string | null = null;
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    const stop = () => {
      failure = "Git command timed out.";
      child.kill();
      // A program that Git started may live on and keep the output open.
      end(-1);
    };
    const limit = command.timeoutMs === undefined ? undefined : setTimeout(stop, command.timeoutMs);
    const end = (exitCode: number) => {
      clearTimeout(limit);
      resolve({ exitCode, stdout, stderr, failure });
    };
    child.on("error", (error) => {
      failure ??= error.message;
      end(-1);
    });
    child.on("close", (code, signal) => {
      if (code === null) {
        failure ??= `Git was stopped by ${signal}.`;
      }
      end(code ?? -1);
    });
    // Git may end before it read everything; its exit code says how it went.
    child.stdin.on("error", () => {});
    child.stdin.end(command.input);
  });
}

export function gitClientFactory(repoPath: string, gitPath: string, askpass?: AskpassEnvironment) {
  let git: SimpleGit = createGit(repoPath, gitPath);

  return {
    getInstance: (): SimpleGit => git,
    /** A separate instance on the same repository, with extra environment variables. */
    withEnv: (extra: Readonly<Record<string, string>>): SimpleGit =>
      createGit(repoPath, gitPath, extra),
    run: (command: GitCommand): Promise<GitOutput> => runGit(repoPath, gitPath, command, askpass),
    getRepo: () => repoPath,
    /** Runs a command that reads `input`, which simple-git cannot give it, and returns its output. */
    pipe: async (
      args: readonly string[],
      input: string,
      extra: Readonly<Record<string, string>> = {}
    ): Promise<string> => {
      const { exitCode, stdout, failure } = await runGit(repoPath, gitPath, {
        args,
        input,
        env: extra
      });
      if (failure !== null || exitCode !== 0) {
        throw new Error(failure ?? `git ${args[0]} exited with ${exitCode}`);
      }
      return stdout;
    },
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
