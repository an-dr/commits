import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { reviewStore } from "@an-dr/commits-core-backend/reviews/reviewStore";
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

describe("reviewStore", () => {
  it("writes, lists and deletes review files, and ignores the folder in Git", async () => {
    const dir = repo();
    expect(await reviewStore(dir, 1, { op: "list" })).toEqual({
      requestId: 1,
      op: "list",
      files: [],
      error: null
    });
    expect((await reviewStore(dir, 2, { op: "write", id: "r-1", content: "{}" })).error).toBeNull();
    expect(fs.readFileSync(path.join(dir, ".commits/.gitignore"), "utf8")).toBe("*\n");
    expect((await reviewStore(dir, 3, { op: "list" })).files).toEqual([
      { id: "r-1", content: "{}" }
    ]);
    await reviewStore(dir, 4, { op: "delete", id: "r-1" });
    expect((await reviewStore(dir, 5, { op: "list" })).files).toEqual([]);
    expect(cp.execFileSync("git", ["status", "--porcelain"], { cwd: dir }).toString()).toBe("");
  });

  it("moves the reviews of an older version without overwriting", async () => {
    const dir = repo();
    const old = path.join(dir, ".tmp-code-review");
    const oldReview = path.join(old, "reviews/r-1.json");
    fs.mkdirSync(path.dirname(oldReview), { recursive: true });
    fs.writeFileSync(path.join(old, ".gitignore"), "*\n");
    fs.writeFileSync(path.join(old, "AGENTS.md"), "old guide");
    fs.writeFileSync(oldReview, "1");
    const files = [{ id: "r-1", content: "1" }];
    expect((await reviewStore(dir, 1, { op: "list" })).files).toEqual(files);
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.readFileSync(path.join(dir, ".commits/AGENTS.md"), "utf8")).toBe("old guide");
    expect(cp.execFileSync("git", ["status", "--porcelain"], { cwd: dir }).toString()).toBe("");

    fs.mkdirSync(path.dirname(oldReview), { recursive: true });
    fs.writeFileSync(oldReview, "other");
    expect((await reviewStore(dir, 2, { op: "list" })).files).toEqual(files);
    expect(fs.readFileSync(oldReview, "utf8")).toBe("other");
  });

  it("refuses names that leave the folder", async () => {
    const dir = repo();
    expect((await reviewStore(dir, 1, { op: "write", id: "../x", content: "{}" })).error).toMatch(
      /not a valid/
    );
    expect(
      (await reviewStore(dir, 2, { op: "export", fileName: "../x.md", content: "" })).error
    ).toMatch(/not a valid/);
  });

  it("writes the agent to-do at the root and other exports under exports", async () => {
    const dir = repo();
    await reviewStore(dir, 1, {
      op: "export",
      fileName: "tmp-code-review-latest.md",
      content: "todo"
    });
    expect(fs.readFileSync(path.join(dir, "tmp-code-review-latest.md"), "utf8")).toBe("todo");
    const result = await reviewStore(dir, 2, { op: "export", fileName: "r-1.md", content: "md" });
    expect(fs.readFileSync(result.path!, "utf8")).toBe("md");
  });
});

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
