import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import {
  commitChanges,
  discardFiles,
  unstageFiles
} from "@an-dr/commits-core-backend/actions/workingTree";
import { stageFiles, workingTreeChanges } from "@an-dr/commits-core-backend/coreHost";
import { gitClientFactory } from "@an-dr/commits-core-backend/gitClient";
import { fullDiffContent } from "@an-dr/commits-core-backend/queries/fullDiffContent";
import { simpleGit } from "simple-git";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { git, makeRepo } from "@tests/backend/helpers";

let repo: string;

beforeEach(() => {
  repo = makeRepo();
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
});

function write(file: string, content: string) {
  fs.writeFileSync(path.join(repo, file), content);
}

function read() {
  const client = gitClientFactory(repo, "git");
  return workingTreeChanges(client);
}

function rows() {
  return read().then((r) => r.changes.map((c) => `${c.staged ? "S" : "W"}:${c.status}:${c.path}`));
}

describe("working-tree actions", () => {
  it("stages, unstages and commits a modified file", async () => {
    write("f", "changed");
    expect(await rows()).toEqual(["W:M:f"]);

    await stageFiles(gitClientFactory(repo, "git"), { files: ["f"] });
    expect(await rows()).toEqual(["S:M:f"]);

    await unstageFiles(simpleGit(repo), { files: ["f"] });
    expect(await rows()).toEqual(["W:M:f"]);

    await stageFiles(gitClientFactory(repo, "git"), { files: ["f"] });
    await commitChanges(simpleGit(repo), {
      message: "  update f  ",
      amend: false
    });
    expect(await rows()).toEqual([]);
    const subject = cp.execFileSync("git", ["log", "-1", "--format=%s"], {
      cwd: repo
    });
    expect(subject.toString().trim()).toBe("update f");
  });

  it("discards a tracked change and deletes an untracked file", async () => {
    write("f", "changed");
    write("new.txt", "new");
    expect(await rows()).toEqual(["W:M:f", "W:U:new.txt"]);

    await discardFiles(simpleGit(repo), { files: ["f"], untracked: false });
    await discardFiles(simpleGit(repo), {
      files: ["new.txt"],
      untracked: true
    });

    expect(await rows()).toEqual([]);
    expect(fs.readFileSync(path.join(repo, "f"), "utf8")).toBe("x");
    expect(fs.existsSync(path.join(repo, "new.txt"))).toBe(false);
  });

  it("refuses an empty commit message and an empty file list", async () => {
    await expect(commitChanges(simpleGit(repo), { message: " ", amend: false })).rejects.toThrow(
      "A commit needs a message."
    );
    await expect(stageFiles(gitClientFactory(repo, "git"), { files: [""] })).rejects.toThrow(
      "Nothing to do."
    );
  });

  it("never reads a file name as an option", async () => {
    write("--force", "odd");
    await stageFiles(gitClientFactory(repo, "git"), { files: ["--force"] });
    expect(await rows()).toEqual(["S:A:--force"]);
  });
});

describe("fullDiffContent for the uncommitted row", () => {
  const request = (staged: boolean) => ({
    repo,
    fromHash: "*",
    toHash: "*",
    oldFilePath: "f",
    newFilePath: "f",
    type: "M" as const,
    staged
  });

  it("compares HEAD with the index on the staged side", async () => {
    write("f", "staged");
    await stageFiles(gitClientFactory(repo, "git"), { files: ["f"] });
    write("f", "working");

    const result = await fullDiffContent(simpleGit(repo), request(true));

    expect(result.oldContent).toBe("x");
    expect(result.newContent).toBe("staged");
    expect(result.diff).toContain("+staged");
  });

  it("compares the index with the working tree on the unstaged side", async () => {
    write("f", "staged");
    await stageFiles(gitClientFactory(repo, "git"), { files: ["f"] });
    write("f", "working");

    const result = await fullDiffContent(simpleGit(repo), request(false));

    expect(result.oldContent).toBe("staged");
    expect(result.newContent).toBe("working");
    expect(result.diff).toContain("+working");
  });
});

describe("a rename in the working tree", () => {
  const body = Array.from({ length: 30 }, (_, n) => `line ${n}\n`).join("");

  /** Renames old.txt to a name pathspecs would treat as a pattern, with one line added. */
  function renameAndEdit() {
    git(["config", "core.autocrlf", "false"], repo);
    write("old.txt", body);
    git(["add", "."], repo);
    git(["commit", "-m", "add old"], repo);
    fs.rmSync(path.join(repo, "old.txt"));
    write("new [1].txt", `${body}edited\n`);
    write("other.txt", "unrelated");
  }

  const request = (staged?: boolean) => ({
    repo,
    fromHash: "*",
    toHash: "*",
    oldFilePath: "old.txt",
    newFilePath: "new [1].txt",
    type: "R" as const,
    staged
  });

  it("is one row before it is staged, and leaves the index alone", async () => {
    renameAndEdit();
    const index = fs.readFileSync(path.join(repo, ".git", "index"));

    const { changes } = await read();

    expect(changes.map((c) => [c.status, c.path, c.oldPath, c.additions, c.deletions])).toEqual([
      ["R", "new [1].txt", "old.txt", 1, 0],
      ["U", "other.txt", undefined, null, null]
    ]);
    expect(fs.readFileSync(path.join(repo, ".git", "index"))).toEqual(index);
    const { diff } = await fullDiffContent(simpleGit(repo), request(false));
    expect(diff).toContain("+edited");
    expect(diff).not.toContain("-line 1\n");
  });

  it("stays one row when it is staged and edited again", async () => {
    renameAndEdit();
    await stageFiles(gitClientFactory(repo, "git"), { files: ["old.txt", "new [1].txt"] });
    write("new [1].txt", `${body}edited\nagain\n`);

    const { changes } = await read();

    expect(changes.filter((c) => c.path === "new [1].txt")).toEqual([
      expect.objectContaining({ status: "R", staged: true, editedSinceStaged: true, additions: 2 })
    ]);
    const result = await fullDiffContent(simpleGit(repo), request());
    expect(result.oldContent).toBe(body);
    expect(result.diff).toContain("+again");

    await unstageFiles(simpleGit(repo), { files: ["old.txt", "new [1].txt"] });
    expect(await rows()).toEqual(["W:R:new [1].txt", "W:U:other.txt"]);
  });

  it("is undone whole by a discard", async () => {
    renameAndEdit();
    await discardFiles(simpleGit(repo), {
      files: ["new [1].txt"],
      untracked: true,
      renamedFrom: "old.txt"
    });
    expect(await rows()).toEqual(["W:U:other.txt"]);
    expect(fs.readFileSync(path.join(repo, "old.txt"), "utf8")).toBe(body);
  });
});

function gitOut(cwd: string, args: string[]) {
  return cp.execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

describe("discardFiles for a submodule", () => {
  let parent: string;
  let subSource: string;
  let recordedSha: string;

  beforeEach(() => {
    subSource = makeRepo();
    git(["commit", "--allow-empty", "-m", "sub initial"], subSource);
    recordedSha = gitOut(subSource, ["rev-parse", "HEAD"]);
    git(["commit", "--allow-empty", "-m", "sub second"], subSource);

    parent = makeRepo();
    git(["-c", "protocol.file.allow=always", "submodule", "add", subSource, "sub"], parent);
    git(["-C", "sub", "checkout", recordedSha], parent);
    git(["add", "sub"], parent);
    git(["commit", "-m", "pin submodule"], parent);
  });

  afterEach(() => {
    fs.rmSync(parent, { recursive: true, force: true });
    fs.rmSync(subSource, { recursive: true, force: true });
  });

  it("restores a clean modified submodule to the recorded commit", async () => {
    const secondSha = gitOut(subSource, ["rev-parse", "HEAD"]);
    git(["-C", "sub", "checkout", secondSha], parent);
    expect(gitOut(parent, ["-C", "sub", "rev-parse", "HEAD"])).toBe(secondSha);

    await discardFiles(simpleGit(parent), { files: ["sub"], untracked: false });
    expect(gitOut(parent, ["-C", "sub", "rev-parse", "HEAD"])).toBe(recordedSha);
  });

  it("refuses to discard a submodule that has uncommitted work of its own", async () => {
    fs.writeFileSync(path.join(parent, "sub", "dirty.txt"), "work in progress\n");
    await expect(
      discardFiles(simpleGit(parent), { files: ["sub"], untracked: false })
    ).rejects.toThrow(/uncommitted changes of its own/i);
  });
});
