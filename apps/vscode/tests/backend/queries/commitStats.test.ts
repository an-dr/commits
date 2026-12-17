import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { createGit, gitClientFactory } from "@an-dr/commits-core-backend/gitClient";
import { commitStats } from "@an-dr/commits-core-backend/queries/commitStats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { git, makeRepo } from "@tests/backend/helpers";

let root: string;
let repo: string;
let hashes: string[];

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ngg-stats-"));
  repo = makeRepo();
  fs.writeFileSync(path.join(repo, "f"), "one\ntwo\n");
  fs.writeFileSync(path.join(repo, "image"), Buffer.from([0, 1, 2]));
  git(["add", "."], repo);
  git(["commit", "-m", "second"], repo);
  hashes = (await createGit(repo, "git").raw(["log", "--format=%H"])).trim().split("\n");
});

afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(repo, { recursive: true, force: true });
});

describe("commitStats", () => {
  it("counts the changed lines of each commit, binary files aside", async () => {
    expect(await commitStats(gitClientFactory(repo, "git"), [...hashes, "--all"])).toEqual({
      [hashes[0]]: [2, 1],
      [hashes[1]]: [1, 0]
    });
  });

  it("downloads the files a partial clone does not have only when asked", async () => {
    git(["config", "uploadpack.allowFilter", "true"], repo);
    const url = pathToFileURL(repo).href;
    git(["clone", "--filter=blob:none", "--no-checkout", url, "partial"], root);
    const partial = path.join(root, "partial");
    // Downloads the one file of the first commit.
    git(["cat-file", "-e", "HEAD^:f"], partial);
    const client = gitClientFactory(partial, "git");
    const complete = { [hashes[0]]: [2, 1], [hashes[1]]: [1, 0] };
    expect(await commitStats(client, hashes)).toEqual({ [hashes[1]]: [1, 0] });

    git(["remote", "set-url", "origin", `${url}-gone`], partial);
    expect(await commitStats(client, hashes, true)).toEqual({
      [hashes[1]]: [1, 0]
    });
    git(["remote", "set-url", "origin", url], partial);
    expect(await commitStats(client, hashes, true)).toEqual(complete);
    expect(await commitStats(client, hashes)).toEqual(complete);
  });

  it("finds the missing files with a Git that stops at the first one", async () => {
    const url = pathToFileURL(repo).href;
    git(["clone", "--filter=blob:none", "--no-checkout", url, "older"], root);
    const older = path.join(root, "older");
    git(["cat-file", "-e", "HEAD^:f"], older);
    const client = gitClientFactory(older, "git");
    // Git before 2.44 exits at a missing file instead of naming it.
    const stopping = {
      ...client,
      pipe: (args: readonly string[], input: string, extra?: Readonly<Record<string, string>>) =>
        args[0] === "cat-file"
          ? Promise.reject(new Error("git cat-file exited with 128"))
          : client.pipe(args, input, extra)
    };
    expect(await commitStats(stopping, hashes)).toEqual({
      [hashes[1]]: [1, 0]
    });
  });
});
