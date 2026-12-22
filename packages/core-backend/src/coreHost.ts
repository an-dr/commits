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
import type {
  RequestDeleteRemoteBranch,
  RequestInProgressAction,
  RequestPullBranch,
  RequestRemoteOperation,
  RequestRepoInProgress,
  RequestSubmoduleUpdate,
  ResponseRepoInProgress
} from "@an-dr/commits-core-protocol/types";

import { type CoreAnswer, type CoreRequest, runInCore } from "./core";
import type { GitClient } from "./gitClient";

/**
 * The operations of the shared core, with Node.js doing what the core asks for:
 * Git commands and file access.
 */

type Host = Pick<GitClient, "run" | "getRepo">;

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
        return { kind: "readFile", text: await readRepositoryFile(repo, request.path) };
      case "readGitFiles":
        return {
          kind: "readGitFiles",
          texts: await Promise.all(
            request.paths.map((file) => readText(path.resolve(repo, file)))
          )
        };
    }
  };
  try {
    return await runInCore<T>(operation, carryOut, name);
  } finally {
    for (const folder of copies) {
      await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const exists = (repo: string, file: string): Promise<boolean> =>
  fs.access(path.resolve(repo, file)).then(
    () => true,
    () => false
  );

const readText = (file: string): Promise<string | null> =>
  fs.readFile(file, "utf8").catch(() => null);

/** The same limit as in the desktop app, `crates/os`. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;

/**
 * Reads a file of the working tree, but none outside the repository: the path
 * comes from the page, and a link can lead anywhere.
 */
async function readRepositoryFile(repo: string, file: string): Promise<string | null> {
  try {
    const root = await fs.realpath(repo);
    const target = await fs.realpath(path.resolve(root, file));
    const inside = path.relative(root, target);
    if (inside === ".." || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)) {
      return null;
    }
    const { size } = await fs.stat(target);
    return size > MAX_FILE_BYTES ? null : await readText(target);
  } catch {
    return null;
  }
}

async function copyIndex(gitDir: string, copies: string[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "commits-index-"));
  copies.push(folder);
  const copy = path.join(folder, "index");
  await fs.copyFile(path.join(gitDir, "index"), copy);
  return copy;
}
