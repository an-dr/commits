import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  type Action,
  answerQuery,
  type Query,
  type QuerySettings,
  type Reply,
  runAction
} from "@an-dr/commits-core-backend/coreHost";
import { gitClientFactory } from "@an-dr/commits-core-backend/gitClient";

export function git(args: string[], cwd: string) {
  cp.execFileSync("git", args, { cwd, stdio: "pipe" });
}

export function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-test-"));
  try {
    git(["init", "-b", "main"], dir);
  } catch {
    git(["init"], dir);
    git(["checkout", "-b", "main"], dir);
  }
  git(["config", "user.email", "t@t.com"], dir);
  git(["config", "user.name", "T"], dir);
  git(["config", "commit.gpgsign", "false"], dir);
  git(["config", "tag.gpgsign", "false"], dir);
  fs.writeFileSync(path.join(dir, "f"), "x");
  git(["add", "."], dir);
  git(["commit", "-m", "init"], dir);
  return dir;
}

/** Runs one action in a repository as the extension does. */
export const act = <K extends Action["command"]>(
  repo: string,
  command: K,
  payload: Omit<Extract<Action, { command: K }>, "command" | "repo">
): Promise<void> =>
  runAction(gitClientFactory(repo, "git"), { command, ...payload } as unknown as Action);

const SETTINGS: QuerySettings = { dateType: "Author Date", showUncommittedChanges: false };

/** Omits from each member of a union, which `Omit` alone does not. */
type OmitEach<T, K extends string> = T extends unknown ? Omit<T, K> : never;

/** Asks one query about a repository as the extension does. */
export async function ask<K extends Query["command"]>(
  repo: string,
  command: K,
  payload: OmitEach<Extract<Query, { command: K }>, "command" | "repo">,
  settings: Partial<QuerySettings> = {}
): Promise<Omit<Reply<K>, "command">> {
  const message = { command, repo, ...payload } as unknown as Extract<Query, { command: K }>;
  const client = gitClientFactory(repo, "git");
  const answered: { command: string } = await answerQuery(client, message, {
    ...SETTINGS,
    ...settings
  });
  const { command: replied, ...reply } = answered;
  if (replied !== command) {
    throw new Error(`${command} was answered with ${replied}`);
  }
  return reply as Omit<Reply<K>, "command">;
}
