import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { ActionPayload, ActionRequest, QueryResult } from "@an-dr/commits-core-protocol/git";
import type {
  RequestDeleteRemoteBranch,
  RequestInProgressAction,
  RequestPullBranch,
  RequestRemoteOperation,
  RequestSubmoduleUpdate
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

/** Staged and unstaged entries of the working tree, with their line counts. */
export const workingTreeChanges = (client: Host) =>
  run<QueryResult<"workingTreeChanges">>(client, { name: "workingTreeChanges" });

async function run<T>(
  client: Host,
  operation: { name: string } & Record<string, unknown>,
  name?: string
): Promise<T> {
  // Folders with copies of the index, deleted when the operation ends.
  const copies: string[] = [];
  const carryOut = async (request: CoreRequest): Promise<CoreAnswer> => {
    switch (request.kind) {
      case "git":
        return { kind: "git", ...(await client.run(request)) };
      case "copyIndex":
        return {
          kind: "copyIndex",
          path: await copyIndex(request.gitDir, copies).catch(() => null)
        };
      case "filesExist":
        return {
          kind: "filesExist",
          exist: await Promise.all(request.paths.map((file) => exists(client.getRepo(), file)))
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

async function copyIndex(gitDir: string, copies: string[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "commits-index-"));
  copies.push(folder);
  const copy = path.join(folder, "index");
  await fs.copyFile(path.join(gitDir, "index"), copy);
  return copy;
}

/** Stages whole files. */
export const stageFiles = (client: Host, { files }: ActionPayload<"stageFiles">) =>
  runAction(client, { command: "stageFiles", files });
