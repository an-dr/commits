import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import type { WatcherPort } from "@an-dr/commits-core-protocol/host/port";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("vscode", () => ({
  RelativePattern: class {
    constructor(
      public base: { fsPath: string },
      public pattern: string
    ) {}
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  window: {},
  workspace: {}
}));

import { resolveGitMetadataDirs } from "@/host/vscodeHostPorts";
import { RepoFileWatcher } from "@/repoFileWatcher";

describe("resolveGitMetadataDirs", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "git-meta-"));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("returns .git for a standard repository", () => {
    const repo = path.join(root, "standard");
    fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
    expect(resolveGitMetadataDirs(repo)).toEqual([path.join(repo, ".git")]);
  });

  it("resolves gitdir for a submodule", () => {
    const repo = path.join(root, "sub");
    const moduleDir = path.join(root, ".git", "modules", "sub");
    fs.mkdirSync(repo, { recursive: true });
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.writeFileSync(path.join(repo, ".git"), "gitdir: ../.git/modules/sub\n");

    expect(resolveGitMetadataDirs(repo)).toEqual([moduleDir]);
  });

  it("resolves both gitdir and commondir for a linked worktree", () => {
    const commonDir = path.join(root, "main", ".git");
    const worktreeGitDir = path.join(commonDir, "worktrees", "wt");
    const wt = path.join(root, "wt");
    fs.mkdirSync(worktreeGitDir, { recursive: true });
    fs.mkdirSync(wt, { recursive: true });
    fs.writeFileSync(path.join(wt, ".git"), `gitdir: ${worktreeGitDir}\n`);
    fs.writeFileSync(path.join(worktreeGitDir, "commondir"), "../..\n");

    expect(resolveGitMetadataDirs(wt)).toEqual([worktreeGitDir, commonDir]);
  });
});

function createHarness(repo = "C:/work/repo") {
  let emit: ((changedPath: string) => void) | undefined;
  const port: WatcherPort = {
    watch: (_repoPath, onChange) => {
      emit = onChange;
      return { dispose: () => {} };
    }
  };
  const onChange = vi.fn();
  const watcher = new RepoFileWatcher(port, onChange);
  watcher.start(repo);
  return { watcher, onChange, emit: (p: string) => emit?.(p) };
}

describe("RepoFileWatcher", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("refreshes on packed-refs, operation markers, and case-differing drive letters", () => {
    const { onChange, emit } = createHarness("C:/work/repo");

    for (const rel of [
      ".git/packed-refs",
      ".git/MERGE_HEAD",
      ".git/rebase-merge/head-name",
      ".git/refs/heads/main"
    ]) {
      emit(`c:/work/repo/${rel}`);
      vi.advanceTimersByTime(750);
    }
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("ignores .git/objects and .git/*.lock files", () => {
    const { onChange, emit } = createHarness("C:/work/repo");

    emit("C:/work/repo/.git/objects/ab/cdef1234");
    emit("C:/work/repo/.git/index.lock");
    emit("C:/work/repo/.git/refs/heads/main.lock");
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("cancels a pending refresh when stopped", () => {
    const { watcher, onChange, emit } = createHarness("C:/work/repo");

    emit("C:/work/repo/.git/HEAD");
    watcher.stop();
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();
  });
});
