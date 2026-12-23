import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type {
  ActionPayload,
  ActionRequest,
  DateType,
  QueryRequest,
  QueryResponse
} from "@an-dr/commits-core-protocol/git";
import type { BlameLineInfo, GitChangeCounts } from "@an-dr/commits-core-protocol/models";
import type {
  RequestDeleteRemoteBranch,
  RequestInProgressAction,
  RequestPullBranch,
  RequestRemoteOperation,
  RequestRepoInProgress,
  RequestSubmoduleUpdate,
  ResponseRepoInProgress
} from "@an-dr/commits-core-protocol/types";

import {
  type CoreAnswer,
  type CoreRequest,
  type GitCommand,
  type GitOutput,
  runInCore
} from "@/core/core";
import {
  deleteFromRepository,
  listRepositoryFolder,
  moveRepositoryFile,
  readRepositoryFile,
  writeRepositoryFile
} from "@/core/repositoryFiles";

/**
 * The operations of the shared core, with Node.js doing what the core asks for:
 * Git commands and file access.
 */

/** What runs Git. A Git client is one. */
interface Host {
  getRepo(): string;
  /** Runs in `repo`, and always answers. */
  run(command: GitCommand, repo: string): Promise<GitOutput>;
}

/** A page message that changes the repository. */
export type Action =
  | { [K in ActionRequest["command"]]: { command: K } & ActionPayload<K> }[ActionRequest["command"]]
  | RequestDeleteRemoteBranch
  | RequestInProgressAction
  | RequestPullBranch
  | RequestRemoteOperation
  | RequestSubmoduleUpdate;

/** Runs one action in the client's repository, and throws what to show when it fails. */
export async function runAction(client: Host, message: Action): Promise<void> {
  const operation = { name: "action", message };
  const error = await run<string | null>(client, operation, message.command);
  if (error !== null) {
    throw new Error(error);
  }
}

type ReviewStoreMessage = Extract<QueryRequest, { command: "reviewStore" }>;
type ReviewStoreReply = Extract<QueryResponse, { command: "reviewStore" }>;

/** A page message that reads the repository. Files of reviews are no part of Git. */
export type Query = Exclude<QueryRequest, { command: "reviewStore" }> | RequestRepoInProgress;

/** The core's reply to a query, which goes to the page as it is. */
export type Reply<K extends Query["command"]> = Extract<
  QueryResponse | ResponseRepoInProgress,
  { command: K }
>;

/** What the user's settings say about replies. */
export interface QuerySettings {
  dateType: DateType;
  showUncommittedChanges: boolean;
}

/** Answers one query about the client's repository. */
export function answerQuery<Q extends Query>(
  client: Host,
  message: Q,
  settings: QuerySettings
): Promise<Reply<Q["command"]>> {
  const context = { now: Math.floor(Date.now() / 1000), ...settings };
  return run(client, { name: "query", message, context }, message.command);
}

const noGit = () => Promise.reject(new Error("Review files need no Git"));

/** Reads or writes review files of a repository, which need not be the client's. */
export function answerReviewStore(
  repo: string,
  message: ReviewStoreMessage
): Promise<ReviewStoreReply> {
  return run({ getRepo: () => repo, run: noGit }, { name: "reviewStore", message });
}

/** What the status bar shows of a repository. */
export interface RepositoryStatus {
  /** `null` while HEAD is detached. */
  readonly branchName: string | null;
  /** `null` before the first commit. */
  readonly headHash: string | null;
  readonly counts: GitChangeCounts;
  /** Commits to push and to pull; `null` without an upstream. */
  readonly sync: { ahead: number; behind: number } | null;
}

/** Reads the branch and the number of changes, or `null` when Git cannot. */
export const readRepositoryStatus = (client: Host): Promise<RepositoryStatus | null> =>
  run(client, { name: "repositoryStatus" });

/** What to blame. `copyDetection`: how far to look in other files, from 0 to 3. */
export type BlameRequest = { path: string; ignoreWhitespace: boolean; copyDetection: number };

/** Who wrote each line of a file, by line from 0. Empty when Git cannot tell. */
export async function readBlame(
  client: Host,
  request: BlameRequest
): Promise<ReadonlyMap<number, BlameLineInfo>> {
  const { commits, lines } = await run<{ commits: BlameLineInfo[]; lines: (number | null)[] }>(
    client,
    { name: "blame", ...request }
  );
  return new Map(
    lines.flatMap((commit, line) => (commit === null ? [] : [[line, commits[commit]] as const]))
  );
}

async function run<T>(
  client: Host,
  operation: { name: string } & Record<string, unknown>,
  name?: string
): Promise<T> {
  // The user may select another repository before the operation ends.
  const repo = client.getRepo();
  // Folders with copies of the index, deleted when the operation ends.
  const copies: string[] = [];
  const carryOut = async (request: CoreRequest): Promise<CoreAnswer> => {
    switch (request.kind) {
      case "git":
        return { kind: "git", ...(await client.run(request, repo)) };
      case "copyIndex":
        return {
          kind: "copyIndex",
          path: await copyIndex(request.gitDir, copies).catch(() => null)
        };
      case "filesExist":
        return {
          kind: "filesExist",
          exist: await Promise.all(request.paths.map((file) => exists(repo, file)))
        };
      case "readFile":
        return {
          kind: "readFile",
          text: await readRepositoryFile(repo, request.path, request.maxBytes)
        };
      case "readGitFiles":
        return {
          kind: "readGitFiles",
          texts: await Promise.all(request.paths.map((file) => readText(path.resolve(repo, file))))
        };
      case "listFolder":
        return listRepositoryFolder(repo, request.path).then(
          (names) => ({ kind: "listFolder", names, error: null }),
          (error: unknown) => ({ kind: "listFolder", names: [], error: messageOf(error) })
        );
      case "writeFile":
        return {
          kind: "writeFile",
          error: await failureOf(writeRepositoryFile(repo, request.path, request.text))
        };
      case "moveFile":
        return {
          kind: "moveFile",
          error: await failureOf(moveRepositoryFile(repo, request.from, request.to))
        };
      case "delete":
        return {
          kind: "delete",
          error: await failureOf(deleteFromRepository(repo, request.path))
        };
    }
  };
  try {
    return await runInCore<T>(operation, carryOut, name);
  } finally {
    await Promise.all(
      copies.map((folder) => fs.rm(folder, { recursive: true, force: true }).catch(() => {}))
    );
  }
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const failureOf = (work: Promise<void>): Promise<string | null> => work.then(() => null, messageOf);

const exists = (repo: string, file: string): Promise<boolean> =>
  fs.access(path.resolve(repo, file)).then(
    () => true,
    () => false
  );

const readText = (file: string): Promise<string | null> =>
  fs.readFile(file, "utf8").catch(() => null);

async function copyIndex(gitDir: string, copies: string[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "commits-index-"));
  copies.push(folder);
  const copy = path.join(folder, "index");
  await fs.copyFile(path.join(gitDir, "index"), copy);
  return copy;
}
