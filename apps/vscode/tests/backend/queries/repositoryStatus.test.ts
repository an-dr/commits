import * as fs from "node:fs";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { readRepositoryStatus } from "@/core/coreHost";
import { gitClientFactory } from "@/git/gitClient";

import { git, makeRepo } from "@tests/backend/helpers";

describe("readRepositoryStatus", () => {
  const folders: string[] = [];
  afterEach(() => {
    for (const folder of folders.splice(0)) {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  function repository() {
    const repo = makeRepo();
    folders.push(repo);
    return { repo, read: () => readRepositoryStatus(gitClientFactory(repo, "git")) };
  }

  it("counts changes and the commits between a branch and its upstream", async () => {
    const { repo, read } = repository();
    git(["branch", "upstream"], repo);
    git(["branch", "--set-upstream-to=upstream"], repo);
    fs.writeFileSync(path.join(repo, "g"), "g");
    git(["add", "."], repo);
    git(["commit", "-m", "second"], repo);
    fs.writeFileSync(path.join(repo, "new file"), "");
    fs.rmSync(path.join(repo, "f"));
    git(["mv", "g", "h"], repo);

    expect(await read()).toEqual({
      branchName: "main",
      headHash: expect.stringMatching(/^[0-9a-f]{40}$/),
      counts: { modified: 2, deleted: 1 },
      sync: { ahead: 1, behind: 0 }
    });
  });

  it("has no branch on a detached HEAD, and nothing without a repository", async () => {
    const { repo, read } = repository();
    git(["checkout", "--detach"], repo);
    expect(await read()).toMatchObject({ branchName: null, sync: null });
    fs.rmSync(path.join(repo, ".git"), { recursive: true, force: true });
    expect(await read()).toBeNull();
  });
});
