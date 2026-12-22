import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { ask, git, makeRepo } from "@tests/backend/helpers";

const repos: string[] = [];
afterEach(() => {
  for (const dir of repos.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function repo(): string {
  const dir = makeRepo();
  repos.push(dir);
  return dir;
}

const rev = (dir: string, ref: string) =>
  cp.execFileSync("git", ["rev-parse", ref], { cwd: dir }).toString().trim();

describe("reviewGit", () => {
  it("answers the review Git reads like the desktop host", async () => {
    const dir = repo();
    const base = rev(dir, "HEAD");
    git(["switch", "-c", "feature"], dir);
    fs.mkdirSync(path.join(dir, "src"));
    fs.writeFileSync(path.join(dir, "src/b.txt"), "b\n");
    git(["add", "."], dir);
    git(["commit", "-m", "feature"], dir);
    const head = rev(dir, "HEAD");

    expect((await ask(dir, "reviewGit", { requestId: 7, op: "tree", hash: head })).paths).toEqual([
      "f",
      "src/b.txt"
    ]);
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "range", base: "main", head: "feature" }))
        .hashes
    ).toEqual([head]);
    expect((await ask(dir, "reviewGit", { requestId: 1, op: "resolve", ref: "main" })).hash).toBe(
      base
    );
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "resolve", ref: "missing" })).hash
    ).toBeNull();
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "mergeBase", a: "main", b: "feature" })).hash
    ).toBe(base);
    expect(
      (
        await ask(dir, "reviewGit", {
          requestId: 1,
          op: "isAncestor",
          ancestor: "feature",
          descendant: "main"
        })
      ).result
    ).toBe(false);
    expect(
      (
        await ask(dir, "reviewGit", {
          requestId: 1,
          op: "isAncestor",
          ancestor: "main",
          descendant: "feature"
        })
      ).result
    ).toBe(true);
    expect((await ask(dir, "reviewGit", { requestId: 1, op: "author" })).name).toBe("T");
    expect((await ask(dir, "reviewGit", { requestId: 1, op: "heads" })).heads).toEqual({
      feature: head,
      main: base
    });
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "files", base, head })).fileChanges?.map(
        (f) => f.newFilePath
      )
    ).toEqual(["src/b.txt"]);
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "show", hash: head, path: "src/b.txt" }))
        .content
    ).toBe("b\n");
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "show", hash: base, path: "src/b.txt" }))
        .content
    ).toBeNull();
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "show", hash: head, path: "../x" })).error
    ).toBe("Invalid revision.");
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "range", base: "--output=x", head: "main" }))
        .error
    ).toBe("Invalid revision.");
    expect(
      (await ask(dir, "reviewGit", { requestId: 1, op: "range", base: "a..b", head: "main" })).error
    ).toBe("Invalid revision.");
  });
});
