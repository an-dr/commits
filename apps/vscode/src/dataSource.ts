import type { BlameLineInfo } from "@an-dr/commits-core-protocol/models";
import type { SimpleGit } from "simple-git";
import type * as vscode from "vscode";

import type { GitCommand } from "@/core/core";
import { readBlame, readRepositoryStatus, type RepositoryStatus } from "@/core/coreHost";
import { createGit, runGit } from "@/git/gitClient";
import { getPathFromStr } from "@/lib/path";

type GitFactory = (repo: string, gitPath: string) => SimpleGit;

/** Blame flags that change Git's output, drawn from the blame settings. */
export type BlameOptions = {
  readonly ignoreWhitespace: boolean;
  /** How many `-C` flags to pass; each widens move/copy detection. */
  readonly detectMoveOrCopyFromOtherFiles: number;
};

/** The names and emails Git would attribute a commit to in one repository. */
export type CurrentUserIdentity = {
  readonly emails: ReadonlySet<string>;
  readonly names: ReadonlySet<string>;
};

/** Git blames paths relative to the repository root. */
function toRepoRelativePath(repo: string, filePath: string) {
  const normalized = getPathFromStr(filePath);
  const root = getPathFromStr(repo);
  return normalized.startsWith(root + "/") ? normalized.substring(root.length + 1) : normalized;
}

/** Splits command output into trimmed, non-empty lines. */
function toLines(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/** Typed Git façade shared by extension views and status services. */
export class DataSource {
  constructor(
    private readonly getGitPath: () => string,
    private readonly gitFactory: GitFactory = createGit
  ) {}

  /** Reads the branch, the commit, and the number of changes. */
  public getRepositoryStatus(repo: string): Promise<RepositoryStatus | null> {
    return readRepositoryStatus(this.host(repo));
  }

  /** Local and remote-tracking branch names, for a checkout picker. */
  public async listBranches(repo: string): Promise<{ local: string[]; remote: string[] } | null> {
    const git = this.gitFactory(repo, this.getGitPath());
    try {
      const stdout = await git.raw([
        "for-each-ref",
        "--format=%(refname)",
        "refs/heads",
        "refs/remotes"
      ]);
      const local: string[] = [];
      const remote: string[] = [];
      for (const ref of toLines(stdout)) {
        if (ref.startsWith("refs/heads/")) {
          local.push(ref.substring("refs/heads/".length));
        } else if (!ref.endsWith("/HEAD")) {
          remote.push(ref.substring("refs/remotes/".length));
        }
      }
      return { local, remote };
    } catch {
      return null;
    }
  }

  /**
   * Checks out a branch: a local one as is, a remote one as a new local
   * tracking branch, or a new branch from HEAD. Resolves to Git's error or null.
   */
  public async checkout(
    repo: string,
    target: { kind: "local" | "remote" | "new"; name: string }
  ): Promise<string | null> {
    const git = this.gitFactory(repo, this.getGitPath());
    const args =
      target.kind === "local"
        ? ["checkout", target.name]
        : target.kind === "remote"
          ? ["checkout", "--track", target.name]
          : ["checkout", "-b", target.name];
    try {
      await git.raw(args);
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** Writes a Git archive without invoking a shell. */
  public async archive(repo: string, ref: string, outputPath: string, type: "tar" | "zip") {
    await this.gitFactory(repo, this.getGitPath()).raw([
      "archive",
      `--format=${type}`,
      `--output=${outputPath}`,
      ref
    ]);
  }

  /** Reads Git's textual submodule summary for a revision range. */
  public async getSubmoduleDiff(
    repo: string,
    fromHash: string,
    toHash: string,
    filePath: string
  ): Promise<string | null> {
    const revisions =
      fromHash === "*" || toHash === "*"
        ? ["HEAD"]
        : fromHash === toHash
          ? [fromHash + "^", fromHash]
          : [fromHash, toHash];
    try {
      return await this.gitFactory(repo, this.getGitPath()).raw([
        "diff",
        "--no-ext-diff",
        "--submodule=log",
        ...revisions,
        "--",
        filePath
      ]);
    } catch {
      return null;
    }
  }

  /** Finds the current path of a file renamed since a revision. */
  public async findRenamedPath(repo: string, hash: string, filePath: string) {
    try {
      const output = await this.gitFactory(repo, this.getGitPath()).raw([
        "diff",
        "--name-status",
        "--find-renames",
        hash,
        "HEAD",
        "--",
        filePath
      ]);
      const match = output.match(/^R\d*\t[^\t]+\t(.+)$/m);
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Reads the identities Git would attribute a commit to in this repository.
   *
   * Both local and global values are collected because either can match a
   * blamed author. Emails are lower-cased for comparison; names are not, since
   * Git treats them as free text.
   */
  public async getCurrentUserIdentity(repo: string): Promise<CurrentUserIdentity | null> {
    const git = this.gitFactory(repo, this.getGitPath());
    const read = async (scope: "--local" | "--global", key: string) => {
      try {
        return (await git.raw(["config", scope, "--get", key])).trim() || null;
      } catch {
        // Git exits non-zero when a key is simply unset.
        return null;
      }
    };
    try {
      const [localEmail, globalEmail, localName, globalName] = await Promise.all([
        read("--local", "user.email"),
        read("--global", "user.email"),
        read("--local", "user.name"),
        read("--global", "user.name")
      ]);
      const emails = new Set<string>();
      const names = new Set<string>();
      for (const email of [localEmail, globalEmail]) {
        if (email !== null) {
          emails.add(email.toLowerCase());
        }
      }
      for (const name of [localName, globalName]) {
        if (name !== null) {
          names.add(name);
        }
      }
      return { emails, names };
    } catch {
      return null;
    }
  }

  /**
   * Reads who wrote each line of a file. The caller blames again on every
   * change of the document, so cancelling stops Git. The result is empty then,
   * and when Git fails, so nothing outdated is shown.
   */
  public async getBlameFile(
    repo: string,
    filePath: string,
    options: BlameOptions,
    token?: vscode.CancellationToken
  ): Promise<ReadonlyMap<number, BlameLineInfo>> {
    const abort = new AbortController();
    const subscription = token?.onCancellationRequested(() => abort.abort());
    try {
      return await readBlame(this.host(repo, abort.signal), {
        path: toRepoRelativePath(repo, filePath),
        ignoreWhitespace: options.ignoreWhitespace,
        copyDetection: options.detectMoveOrCopyFromOtherFiles
      });
    } finally {
      subscription?.dispose();
    }
  }

  /** Runs what the shared core asks for in `repo`, until `signal` stops it. */
  private host(repo: string, signal?: AbortSignal) {
    return {
      getRepo: () => repo,
      run: (command: GitCommand) => runGit(repo, this.getGitPath(), command, undefined, signal)
    };
  }
}
