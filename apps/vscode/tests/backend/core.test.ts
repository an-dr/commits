import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type CoreAnswer, type GitCommand, parseSubmoduleEntries, runInCore } from "@/core/core";
import { answerQuery, runAction } from "@/core/coreHost";
import { gitClientFactory } from "@/git/gitClient";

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
    const name = "ж🙂".repeat(50_000);
    expect(parseSubmoduleEntries(`-0123456 ${name}\n`)).toEqual([
      { path: name, state: "uninitialized" }
    ]);
  });

  it("says where in the core a call failed, and answers the next one", () => {
    expect(() => parseSubmoduleEntries(1 as never)).toThrow(
      /parseSubmoduleEntries: panicked at crates.core-wasm.src.lib\.rs:\d+:\d+/
    );
    expect(parseSubmoduleEntries("")).toEqual([]);
  });

  it("keeps operations that run at the same time apart", async () => {
    expect(await Promise.all([stage("a", 20), stage("b", 0)])).toEqual(["a", "b"]);
  });

  it("names the operation and the source line when an answer is wrong", async () => {
    const wrong = runInCore({ name: "diffBase", from: "abcd", to: "abcd" }, () =>
      Promise.resolve({ kind: "copyIndex", path: null })
    );
    await expect(wrong).rejects.toThrow(/diffBase: panicked at crates.core.src.system\.rs:\d+:\d+/);
  });
});

const email = (folder: string) =>
  cp.execFileSync("git", ["config", "user.email"], { cwd: folder }).toString().trim();

describe("the core's host", () => {
  let repo: string;

  beforeEach(() => {
    repo = makeRepo();
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  it("answers when Git cannot start, fails, or takes too long", async () => {
    const command = {
      args: ["rev-parse", "nothing"],
      input: "",
      env: {},
      credentials: false,
      timeoutMs: 10_000
    };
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

  it("runs only so many commands at the same time, and all of them in the end", async () => {
    const log = path.join(repo, "log");
    // Node.js stands in for Git: it says when it starts and when it ends.
    const script = `const fs = require("node:fs");
      const say = (word) => fs.appendFileSync(${JSON.stringify(log)}, word + "\\n");
      say("start");
      setTimeout(() => say("end"), 150);`;
    const command = { args: ["-e", script], input: "", env: {}, credentials: false };
    const views = [gitClientFactory(repo, "node"), gitClientFactory(repo, "node")];
    const runs = Array.from({ length: 20 }, (_, index) =>
      views[index % 2].run({ ...command, timeoutMs: 20_000 })
    );
    // One that cannot start gives its place back, too.
    const missing = gitClientFactory(repo, "no-such-git").run({ ...command, timeoutMs: 20_000 });

    const outputs = await Promise.all(runs);
    expect((await missing).failure).toContain("no-such-git");
    expect(outputs.every(({ exitCode }) => exitCode === 0)).toBe(true);
    let [running, most] = [0, 0];
    for (const word of fs.readFileSync(log, "utf8").trim().split("\n")) {
      running += word === "start" ? 1 : -1;
      most = Math.max(most, running);
    }
    expect(running).toBe(0);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(8);
  });

  it("gives the password prompt only to a command that may need it", async () => {
    vi.stubEnv("GIT_ASKPASS", "inherited");
    const client = gitClientFactory(repo, "git", () => ({ GIT_ASKPASS: "prompt" }));
    const show = "!echo $GIT_ASKPASS,";
    const ask = async (credentials: boolean) => {
      const args = ["-c", `alias.show-env=${show}`, "show-env"];
      return (
        await client.run({ args, input: "", env: {}, credentials, timeoutMs: 10_000 })
      ).stdout.trim();
    };

    expect(await ask(true)).toBe("prompt,");
    expect(await ask(false)).toBe(",");
    vi.unstubAllEnvs();
  });

  it("stays in the repository it started in when another one is selected", async () => {
    const other = makeRepo();
    try {
      fs.writeFileSync(path.join(repo, "only-here"), "x");
      const client = gitClientFactory(repo, "git");
      const switching = {
        ...client,
        run: (...args: Parameters<typeof client.run>) => {
          const running = client.run(...args);
          client.setRepo(other);
          return running;
        }
      };
      const { changes } = await answerQuery(
        switching,
        { command: "workingTreeChanges", repo },
        { dateType: "Author Date", showUncommittedChanges: true }
      );
      expect(changes.map((change) => change.path)).toEqual(["only-here"]);

      client.setRepo(repo);
      await runAction(switching, {
        command: "setAuthorIdentity",
        name: "New",
        email: "new@example.com",
        scope: "local"
      });
      expect([email(repo), email(other)]).toEqual(["new@example.com", "t@t.com"]);
    } finally {
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  it("deletes the copy of the index when the operation ends", async () => {
    fs.renameSync(path.join(repo, "f"), path.join(repo, "g"));
    const client = gitClientFactory(repo, "git");
    let copy = "";

    const watched = {
      getRepo: client.getRepo,
      run: (command: GitCommand) => {
        copy = command.env["GIT_INDEX_FILE"] ?? copy;
        return client.run(command);
      }
    };
    const { changes } = await answerQuery(
      watched,
      { command: "workingTreeChanges", repo },
      { dateType: "Author Date", showUncommittedChanges: true }
    );

    expect(changes.map((change) => change.status)).toEqual(["R"]);
    expect(copy).not.toBe("");
    expect(fs.existsSync(path.dirname(copy))).toBe(false);
    const listed = cp.execFileSync("git", ["ls-files"], { cwd: repo }).toString();
    expect(listed.trim()).toBe("f");
  });
});
