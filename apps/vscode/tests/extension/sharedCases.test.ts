import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { RequestMessage } from "@an-dr/commits-core-protocol/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DataSource } from "@/dataSource";
import { registerMessageHandlers } from "@/extension/messageHandler";
import { type RemoteOperation, runRemoteOperationWithGit } from "@/extension/remoteOperations";
import { gitClientFactory } from "@/git/gitClient";

/**
 * Runs the cases both products must answer the same way. The desktop app runs
 * the same file. Docs: Testing
 */

type Step = { write?: string; text?: string; delete?: string; git?: string[]; fails?: boolean };
/** A page message with its reply, or a Git command that shows what the messages did. */
type Exchange = { message: { command: string }; reply: object } | { git: string[]; prints: string };
type Case = { name: string; setup: Step[]; exchange: Exchange[] };

const CASES: Case[] = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, "../../../../packages/core-protocol/cases/git.json"),
    "utf8"
  )
);
const DATE = "1700000000 +0000";

let repo = "";

function git(args: string[]): string {
  const env = { ...process.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE };
  return cp.execFileSync("git", args, { cwd: repo, stdio: "pipe", env }).toString().trim();
}

function setUp(steps: Step[]) {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "commits-case-"));
  git(["init", "-b", "main"]);
  git(["config", "user.name", "Case Author"]);
  git(["config", "user.email", "author@example.com"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["config", "core.autocrlf", "false"]);
  // The developer's own settings would change the replies.
  git(["config", "tag.gpgsign", "false"]);
  git(["config", "diff.noprefix", "false"]);
  git(["config", "diff.mnemonicPrefix", "false"]);
  for (const step of steps) {
    if (step.write !== undefined) {
      const file = path.join(repo, step.write);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, step.text!);
    } else if (step.delete !== undefined) {
      fs.rmSync(path.join(repo, step.delete));
    } else if (step.fails) {
      expect(() => git(step.git!)).toThrow();
    } else {
      git(step.git!);
    }
  }
}

/**
 * Replaces `{repo}` with the path and `{<revision>}` with its hash. `{error}`
 * stands for any error text: Git's own words differ between versions.
 */
function fill<T>(value: T): T {
  return JSON.parse(JSON.stringify(value), (_key, field) => {
    if (typeof field === "object" && field !== null && !Array.isArray(field)) {
      // A reply can have hashes as names, too.
      return Object.fromEntries(
        Object.entries(field).map(([key, inner]) => [/^\{.+\}$/.test(key) ? fill(key) : key, inner])
      );
    }
    const name = typeof field === "string" ? /^\{(.+)\}$/.exec(field)?.[1] : undefined;
    if (name === undefined) {
      return field;
    }
    return name === "repo" ? repo : name === "error" ? { error: true } : git(["rev-parse", name]);
  });
}

/** The extension's own message handlers on a real repository. */
function createHandlers() {
  const handlers = new Map<string, (message: RequestMessage) => void | Promise<void>>();
  const post = vi.fn();
  const gitClient = gitClientFactory(repo, "git");
  registerMessageHandlers(
    {
      onMessage: (command: string, handler: (message: RequestMessage) => void) =>
        handlers.set(command, handler),
      post
    } as never,
    {
      config: {
        gitPath: () => "git",
        dateType: () => "Author Date",
        showUncommittedChanges: () => true
      },
      gitClient,
      dataSource: new DataSource(() => "git"),
      gitStatusMonitor: { selectRepo: vi.fn() },
      repoFileWatcher: { start: vi.fn() },
      runRemoteOperation: (operation: RemoteOperation) =>
        runRemoteOperationWithGit(() => "git")(operation, repo, {})
    } as never
  );
  void handlers.get("selectRepo")!({ command: "selectRepo", repo } as never);
  return async (message: { command: string }) => {
    post.mockClear();
    await handlers.get(message.command)!(message as never);
    // As the page receives it: a field that is undefined is not sent.
    return JSON.parse(JSON.stringify(post.mock.calls[0][0]));
  };
}

describe("shared cases", () => {
  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  it.each(CASES)("$name", async ({ setup, exchange }) => {
    setUp(setup);
    const answer = createHandlers();
    for (const step of exchange) {
      if ("git" in step) {
        expect(git(step.git)).toBe(step.prints);
        continue;
      }
      // Each message sees what the one before it did.
      // eslint-disable-next-line no-await-in-loop
      const actual = await answer(fill(step.message));
      const expected = fill(step.reply) as { status?: unknown; error?: unknown };
      for (const field of ["status", "error"] as const) {
        if (typeof expected[field] === "object" && expected[field] !== null) {
          expected[field] = expect.stringMatching(/./);
        }
      }
      expect(actual).toEqual(expected);
    }
  });
});
