import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ask, git, makeRepo } from "@tests/backend/helpers";

let repo: string;
let modifyHash: string;
let addHash: string;

beforeAll(() => {
  repo = makeRepo();
  fs.writeFileSync(path.join(repo, "f"), "one\ntwo\n");
  git(["commit", "-am", "base"], repo);

  fs.writeFileSync(path.join(repo, "f"), "one\nTWO\n");
  git(["commit", "-am", "modify"], repo);
  modifyHash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();

  fs.writeFileSync(path.join(repo, "added"), "new file\n");
  git(["add", "."], repo);
  git(["commit", "-m", "add"], repo);
  addHash = cp.execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo }).toString().trim();
});

afterAll(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("fullDiffContent", () => {
  it("returns both endpoints and the diff for a modified file", async () => {
    const result = await ask(repo, "fullDiffContent", {
      fromHash: modifyHash,
      toHash: modifyHash,
      oldFilePath: "f",
      newFilePath: "f",
      type: "M"
    });

    expect(result.oldExists).toBe(true);
    expect(result.newExists).toBe(true);
    expect(result.oldContent).toBe("one\ntwo\n");
    expect(result.newContent).toBe("one\nTWO\n");
    expect(result.diff).toContain("+TWO");
  });

  it("ignores the user's external diff tool", async () => {
    git(["config", "diff.external", "echo external"], repo);
    try {
      const result = await ask(repo, "fullDiffContent", {
        fromHash: modifyHash,
        toHash: modifyHash,
        oldFilePath: "f",
        newFilePath: "f",
        type: "M"
      });
      expect(result.diff).toContain("+TWO");
    } finally {
      git(["config", "--unset", "diff.external"], repo);
    }
  });

  it("reports the old side as absent for an added file", async () => {
    const result = await ask(repo, "fullDiffContent", {
      fromHash: addHash,
      toHash: addHash,
      oldFilePath: "added",
      newFilePath: "added",
      type: "A"
    });

    expect(result.oldExists).toBe(false);
    expect(result.oldContent).toBeNull();
    expect(result.newContent).toBe("new file\n");
  });

  it("reads the working tree as the new side for uncommitted changes", async () => {
    fs.writeFileSync(path.join(repo, "f"), "one\nTHREE\n");
    try {
      const result = await ask(repo, "fullDiffContent", {
        fromHash: "*",
        toHash: "*",
        oldFilePath: "f",
        newFilePath: "f",
        type: "M"
      });

      expect(result.oldContent).toBe("one\nTWO\n");
      expect(result.newContent).toBe("one\nTHREE\n");
      expect(result.diff).toContain("+THREE");
    } finally {
      git(["checkout", "--", "f"], repo);
    }
  });

  it("diffs the root commit against the empty tree instead of failing", async () => {
    const rootHash = cp
      .execFileSync("git", ["rev-list", "--max-parents=0", "HEAD"], {
        cwd: repo
      })
      .toString()
      .trim();

    const result = await ask(repo, "fullDiffContent", {
      fromHash: rootHash,
      toHash: rootHash,
      oldFilePath: "f",
      newFilePath: "f",
      type: "A"
    });

    expect(result.diff).not.toBeNull();
    expect(result.diff).toContain("+x");
    expect(result.oldExists).toBe(false);
    expect(result.newExists).toBe(true);
  });

  it("refuses a working-tree path that escapes the repository", async () => {
    const result = await ask(repo, "fullDiffContent", {
      fromHash: "*",
      toHash: "*",
      oldFilePath: "f",
      newFilePath: "../outside.txt",
      type: "M"
    });

    expect(result.newExists).toBe(false);
    expect(result.newContent).toBeNull();
  });

  it("returns a null diff rather than throwing when the path is unknown", async () => {
    const result = await ask(repo, "fullDiffContent", {
      fromHash: modifyHash,
      toHash: modifyHash,
      oldFilePath: "missing",
      newFilePath: "missing",
      type: "M"
    });

    expect(result.oldExists).toBe(false);
    expect(result.newExists).toBe(false);
    expect(result.diff).toBe("");
  });

  it("synthesizes an addition diff for an untracked file", async () => {
    fs.writeFileSync(path.join(repo, "untracked.md"), "line 1\nline 2\n");
    const result = await ask(repo, "fullDiffContent", {
      fromHash: "*",
      toHash: "*",
      oldFilePath: "untracked.md",
      newFilePath: "untracked.md",
      type: "A",
      staged: false
    });

    expect(result.oldExists).toBe(false);
    expect(result.newExists).toBe(true);
    expect(result.diff).toContain("@@ -0,0 +1,2 @@");
    expect(result.diff).toContain("+line 1");
    expect(result.diff).toContain("+line 2");
  });

  it("does not follow a link out of the repository, or read a large file", async () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-outside-"));
    try {
      fs.writeFileSync(path.join(outside, "secret"), "secret");
      // A junction needs no special right on Windows.
      fs.symlinkSync(outside, path.join(repo, "link"), "junction");
      fs.writeFileSync(path.join(repo, "large"), Buffer.alloc(4 * 1024 * 1024 + 1, "x"));
      for (const newFilePath of ["link/secret", path.join(outside, "secret"), "large"]) {
        // One after the other, so that a failure names its file.
        // eslint-disable-next-line no-await-in-loop
        const result = await ask(repo, "fullDiffContent", {
          fromHash: "*",
          toHash: "*",
          oldFilePath: newFilePath,
          newFilePath,
          type: "M"
        });
        expect(result, newFilePath).toMatchObject({ newExists: false, newContent: null });
      }
    } finally {
      fs.rmSync(path.join(repo, "link"), { force: true, recursive: true });
      fs.rmSync(path.join(repo, "large"), { force: true });
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
