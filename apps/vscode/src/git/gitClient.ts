import { spawn } from "node:child_process";
import * as fs from "node:fs";

import type { SimpleGit } from "simple-git";
import { simpleGit } from "simple-git";

import type { GitCommand, GitOutput } from "@/core/core";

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
export function gitEnvironment(
  extra: Readonly<Record<string, string>> = {}
): Record<string, string> {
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
export function createGit(baseDir: string, gitPath: string): SimpleGit {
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
  }).env(gitEnvironment());
}

/** What answers Git's questions for a password, as environment variables. */
export type AskpassEnvironment = () => Readonly<Record<string, string>>;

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

/**
 * How many commands of the core run at the same time, in all views together. The
 * desktop app has the same limit. Views refresh together, and each refresh asks
 * for a dozen commands at once.
 */
const MAX_PROCESSES = 8;
let running = 0;
const waiting: (() => void)[] = [];

/**
 * Runs one command, as soon as there is a place for it, and always answers,
 * whatever happens to it. Its time limit starts with it. `signal` stops it.
 */
export async function runGit(...command: Parameters<typeof startGit>): Promise<GitOutput> {
  if (running < MAX_PROCESSES) {
    running += 1;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await startGit(...command);
  } finally {
    // The place goes to the next in line, or becomes free.
    const next = waiting.shift();
    if (next === undefined) {
      running -= 1;
    } else {
      next();
    }
  }
}

function startGit(
  repoPath: string,
  gitPath: string,
  command: GitCommand,
  askpass: AskpassEnvironment = () => ({}),
  signal?: AbortSignal
): Promise<GitOutput> {
  return new Promise((resolve) => {
    const child = spawn(gitPath, command.args, {
      cwd: repoPath,
      env: gitEnvironment({
        ...(command.credentials ? credentialEnvironment(askpass) : {}),
        ...command.env
      }),
      windowsHide: true,
      signal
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
    const limit = setTimeout(stop, command.timeoutMs);
    const end = (exitCode: number) => {
      clearTimeout(limit);
      resolve({ exitCode, stdout, stderr, failure });
    };
    child.on("error", (error) => {
      failure ??= error.message;
      end(-1);
    });
    child.on("close", (code, stoppedBy) => {
      if (code === null) {
        failure ??= `Git was stopped by ${stoppedBy}.`;
      }
      end(code ?? -1);
    });
    // Git may end before it read everything; its exit code says how it went.
    child.stdin.on("error", () => {});
    child.stdin.end(command.input);
  });
}

/**
 * Returns `repoPath` when it still exists on disk, otherwise `fallback`.
 * `simple-git` throws synchronously if initialized with a missing directory,
 * which happens when a remembered repository (such as a removed submodule)
 * was deleted before the extension or a view opened.
 */
export function existingRepoPath(repoPath: string | null | undefined, fallback = ""): string {
  return repoPath && fs.existsSync(repoPath) ? repoPath : fallback;
}

export function gitClientFactory(repoPath: string, gitPath: string, askpass?: AskpassEnvironment) {
  let git: SimpleGit = createGit(repoPath, gitPath);

  return {
    getInstance: (): SimpleGit => git,
    /** Runs in `repo`, for work that must not follow when another repository is selected. */
    run: (command: GitCommand, repo = repoPath): Promise<GitOutput> =>
      runGit(repo, gitPath, command, askpass),
    getRepo: () => repoPath,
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
