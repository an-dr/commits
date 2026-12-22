import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { act, git, makeRepo } from "@tests/backend/helpers";

const cleanup: string[] = [];

function makeConflictedMerge(): string {
  const repo = makeRepo();
  cleanup.push(repo);
  git(["checkout", "-b", "feature"], repo);
  fs.writeFileSync(path.join(repo, "f"), "feature");
  git(["add", "f"], repo);
  git(["commit", "-m", "feature"], repo);
  git(["checkout", "main"], repo);
  fs.writeFileSync(path.join(repo, "f"), "main");
  git(["add", "f"], repo);
  git(["commit", "-m", "main"], repo);
  expect(() => git(["merge", "feature"], repo)).toThrow();
  return repo;
}

afterEach(() => {
  for (const repo of cleanup.splice(0)) {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

describe("inProgressAction", () => {
  it("aborts a conflicted merge in a disposable repository", async () => {
    const repo = makeConflictedMerge();
    await act(repo, "inProgressAction", { operationType: "merge", action: "abort" });

    expect(fs.readFileSync(path.join(repo, "f"), "utf8")).toBe("main");
    expect(() => git(["rev-parse", "--verify", "MERGE_HEAD"], repo)).toThrow();
  });

  it("continues a merge after its conflict is resolved", async () => {
    const repo = makeConflictedMerge();
    fs.writeFileSync(path.join(repo, "f"), "resolved");
    git(["add", "f"], repo);

    await act(repo, "inProgressAction", { operationType: "merge", action: "continue" });

    expect(fs.readFileSync(path.join(repo, "f"), "utf8")).toBe("resolved");
    expect(() => git(["rev-parse", "--verify", "MERGE_HEAD"], repo)).toThrow();
  });
});
