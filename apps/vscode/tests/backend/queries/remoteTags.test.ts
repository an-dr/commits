import * as fs from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ask, git, makeRepo } from "@tests/backend/helpers";

let repo: string;
let remote: string;

beforeEach(() => {
  repo = makeRepo();
  remote = makeRepo();
});

afterEach(() => {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(remote, { recursive: true, force: true });
});

describe("remoteTags", () => {
  it("names the remote that new tags are pushed to", async () => {
    git(["tag", "v1"], remote);
    git(["tag", "-a", "v2", "-m", "two"], remote);
    git(["remote", "add", "fork", remote], repo);
    git(["remote", "add", "origin", repo], repo);
    git(["config", "remote.pushDefault", "fork"], repo);
    expect((await ask(repo, "remoteTags", {})).tags).toEqual({ v1: "fork", v2: "fork" });
  });

  it("knows nothing without a remote that answers", async () => {
    expect((await ask(repo, "remoteTags", {})).tags).toBeNull();
    git(["remote", "add", "origin", `${remote}-gone`], repo);
    expect((await ask(repo, "remoteTags", {})).tags).toBeNull();
  });
});
