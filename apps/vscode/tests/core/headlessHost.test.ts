import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ask, git, makeRepo } from "@tests/backend/helpers";

let repo: string;
let head: string;

beforeAll(() => {
  repo = makeRepo();
  fs.writeFileSync(path.join(repo, "f"), "one\ntwo\n");
  git(["commit", "-am", "second"], repo);
  head = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
});

afterAll(() => {
  try {
    fs.rmSync(repo, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50
    });
  } catch {
    /* the OS reclaims the temp directory */
  }
});

/**
 * These tests exercise the core with no VS Code anywhere. A leak the
 * lint rule cannot see — code that only works because VS Code happened to be
 * loaded — fails here.
 */
describe("the core under a non-VS Code host", () => {
  it("cannot load the vscode module at all", async () => {
    // Nothing under test may depend on this resolving.
    await expect(import("vscode")).rejects.toThrow();
  });

  it("reads Git history with only Git", async () => {
    const result = await ask(repo, "loadCommits", {
      branchName: "",
      maxCommits: 10,
      showRemoteBranches: true,
      hard: true
    });

    expect(result.commits.length).toBeGreaterThan(0);
    expect(result.head).toBe(head);
  });

  it("answers a file diff and a commit comparison", async () => {
    const diff = await ask(repo, "fullDiffContent", {
      fromHash: head,
      toHash: head,
      oldFilePath: "f",
      newFilePath: "f",
      type: "M"
    });
    expect(diff.newContent).toBe("one\ntwo\n");

    const comparison = await ask(repo, "commitComparison", {
      fromHash: head,
      toHash: head
    });
    expect(comparison.error).toBeNull();
  });
});
