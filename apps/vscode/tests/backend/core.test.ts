import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { type CoreAnswer, parseRemotes, runInCore } from "@an-dr/commits-core-backend/core";
import { workingTreeChanges } from "@an-dr/commits-core-backend/coreHost";
import { gitClientFactory } from "@an-dr/commits-core-backend/gitClient";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeRepo } from "@tests/backend/helpers";

/** Stages a file on a host whose Git fails after a delay, naming the file. */
const stage = (file: string, delay: number) =>
  runInCore(
    { name: "action", message: { command: "stageFiles", files: [file] } },
    async (): Promise<CoreAnswer> => {
      await new Promise((resolve) => setTimeout(resolve, delay));
      return { kind: "git", exitCode: 1, stdout: "", stderr: file, failure: null };
    }
  );

describe("the shared core", () => {
  it("exchanges text that is not ASCII, in any length", () => {
    const url = `https://example.com/${"ж🙂".repeat(50_000)}`;
    expect(parseRemotes(`origin\t${url} (fetch)\n`)).toEqual({ origin: url });
  });

  it("says where in the core a call failed, and answers the next one", () => {
    expect(() => parseRemotes(1 as never)).toThrow(
      /parseRemotes: panicked at crates.core-wasm.src.lib\.rs:\d+:\d+/
    );
    expect(parseRemotes("")).toEqual({});
  });

  it("keeps operations that run at the same time apart", async () => {
    expect(await Promise.all([stage("a", 20), stage("b", 0)])).toEqual(["a", "b"]);
  });

  it("names the operation and the source line when an answer is wrong", async () => {
    const wrong = runInCore({ name: "workingTreeChanges" }, () =>
      Promise.resolve({ kind: "copyIndex", path: null })
    );
    await expect(wrong).rejects.toThrow(
      /workingTreeChanges: panicked at crates.core.src.system\.rs:\d+:\d+/
    );
  });
});

describe("the core's host", () => {
  let repo: string;

  beforeEach(() => {
    repo = makeRepo();
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("answers when Git cannot start, fails, or takes too long", async () => {
    const command = { args: ["rev-parse", "nothing"], input: "", env: {}, timeoutMs: 10_000 };
    const failed = await gitClientFactory(repo, "git").run(command);
    expect(failed).toMatchObject({ exitCode: 128, failure: null });
    const missing = await gitClientFactory(repo, "no-such-git").run(command);
    expect(missing.failure).toContain("no-such-git");

    const started = Date.now();
    // Not in the repository: the sleeping program outlives Git and keeps its folder in use.
    const slow = await gitClientFactory(os.tmpdir(), "git").run({
      ...command,
      args: ["-c", "alias.wait=!sleep 3", "wait"],
      timeoutMs: 100
    });
    expect(slow.failure).toBe("Git command timed out.");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("gives the password prompt only to a command that may need it, and never an editor", async () => {
    vi.stubEnv("GIT_ASKPASS", "inherited");
    const client = gitClientFactory(repo, "git", () => ({ GIT_ASKPASS: "prompt" }));
    const show = "!echo $GIT_ASKPASS,$GIT_EDITOR";
    const ask = async (credentials: boolean) => {
      const args = ["-c", `alias.show-env=${show}`, "show-env"];
      return (await client.run({ args, input: "", env: {}, credentials })).stdout.trim();
    };

    expect(await ask(true)).toBe("prompt,true");
    expect(await ask(false)).toBe(",true");
    vi.unstubAllEnvs();
  });

  it("deletes the copy of the index when the operation ends", async () => {
    fs.renameSync(path.join(repo, "f"), path.join(repo, "g"));
    const client = gitClientFactory(repo, "git");
    let copy = "";

    const { changes } = await workingTreeChanges({
      getRepo: client.getRepo,
      run: (command) => {
        copy = command.env["GIT_INDEX_FILE"] ?? copy;
        return client.run(command);
      }
    });

    expect(changes.map((change) => change.status)).toEqual(["R"]);
    expect(copy).not.toBe("");
    expect(fs.existsSync(path.dirname(copy))).toBe(false);
    const listed = cp.execFileSync("git", ["ls-files"], { cwd: repo }).toString();
    expect(listed.trim()).toBe("f");
  });
});
