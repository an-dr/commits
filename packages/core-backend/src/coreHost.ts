import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { ActionPayload, QueryResult } from "@an-dr/commits-core-protocol/git";

import { type CoreAnswer, type CoreRequest, runInCore } from "./core";
import type { GitClient } from "./gitClient";

/**
 * The operations of the shared core, with Node.js doing what the core asks for:
 * Git commands and file access.
 */

type Runner = Pick<GitClient, "run">;

export async function stageFiles(
  client: Runner,
  { files }: ActionPayload<"stageFiles">
): Promise<void> {
  const error = await run<string | null>(client, { name: "stageFiles", files });
  if (error !== null) {
    throw new Error(error);
  }
}

/** Staged and unstaged entries of the working tree, with their line counts. */
export const workingTreeChanges = (client: Runner) =>
  run<QueryResult<"workingTreeChanges">>(client, { name: "workingTreeChanges" });

async function run<T>(
  client: Runner,
  operation: { name: string } & Record<string, unknown>
): Promise<T> {
  // Folders with copies of the index, deleted when the operation ends.
  const copies: string[] = [];
  const carryOut = async (request: CoreRequest): Promise<CoreAnswer> =>
    request.kind === "git"
      ? { kind: "git", ...(await client.run(request)) }
      : { kind: "copyIndex", path: await copyIndex(request.gitDir, copies).catch(() => null) };
  try {
    return await runInCore<T>(operation, carryOut);
  } finally {
    for (const folder of copies) {
      await fs.rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function copyIndex(gitDir: string, copies: string[]): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "commits-index-"));
  copies.push(folder);
  const copy = path.join(folder, "index");
  await fs.copyFile(path.join(gitDir, "index"), copy);
  return copy;
}
