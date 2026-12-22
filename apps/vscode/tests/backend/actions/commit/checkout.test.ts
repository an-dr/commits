import * as cp from "node:child_process";
import * as fs from "node:fs";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { act, makeRepo } from "@tests/backend/helpers";

let repo: string;
let commitHash: string;

beforeAll(() => {
  repo = makeRepo();
  commitHash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("checkoutCommit", () => {
  it("checks out a commit hash (detaches HEAD)", async () => {
    await act(repo, "checkoutCommit", { commitHash });

    const head = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
    expect(head).toBe(commitHash);
  });

  it("throws for a nonexistent commit hash", async () => {
    await expect(
      act(repo, "checkoutCommit", {
        commitHash: "0000000000000000000000000000000000000000"
      })
    ).rejects.toThrow();
  });
});
