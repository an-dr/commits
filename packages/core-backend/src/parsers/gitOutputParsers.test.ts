import { describe, expect, it } from "vitest";
import {
  parseNumStatCounts,
  parseRemotes,
  parseSubmoduleEntries,
  parseUpstreams,
  parseWorkingTreeChanges,
  parseAuthorIdentity,
} from "./gitOutputParsers";

describe("parseSubmoduleEntries", () => {
  it("tells the four states apart by their leading marker", () => {
    const stdout = [
      " 7db87137f0bbec0c75a94ab93c7544764af84517 vendor/current (abi-v1.0.0)",
      "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/uninitialized",
      "+e425e3d2f92c96d2146f83a1b23de235c75d1758 vendor/out-of-sync (heads/main)",
      "U0200cd23a33886a189787b2845fc9834a0530587 vendor/conflicted",
    ].join("\n");

    expect(parseSubmoduleEntries(stdout)).toEqual([
      { path: "vendor/current", state: "upToDate" },
      { path: "vendor/uninitialized", state: "uninitialized" },
      { path: "vendor/out-of-sync", state: "outOfDate" },
      { path: "vendor/conflicted", state: "conflicted" },
    ]);
  });

  it("reads nested submodule paths from --recursive output", () => {
    const stdout = [
      " 7db87137f0bbec0c75a94ab93c7544764af84517 vendor/bones (abi-v1.0.0)",
      " 0200cd23a33886a189787b2845fc9834a0530587 vendor/bones/vendor/pubsub-bus (v3.1.0-1-g0200cd2)",
      "",
    ].join("\n");

    expect(parseSubmoduleEntries(stdout).map((entry) => entry.path)).toEqual([
      "vendor/bones",
      "vendor/bones/vendor/pubsub-bus",
    ]);
  });

  it("returns nothing for a repository with no submodules", () => {
    expect(parseSubmoduleEntries("")).toEqual([]);
  });

  it("keeps a path that contains spaces, dropping only the describe suffix", () => {
    const stdout = " 7db87137f0bbec0c75a94ab93c7544764af84517 vendor/my libs/bones (v1.0.0)";

    expect(parseSubmoduleEntries(stdout)).toEqual([
      { path: "vendor/my libs/bones", state: "upToDate" },
    ]);
  });

  it("ignores lines that are not a status line, and CRLF endings", () => {
    const stdout = "warning: something\r\n-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/x\r\n";

    expect(parseSubmoduleEntries(stdout)).toEqual([
      { path: "vendor/x", state: "uninitialized" },
    ]);
  });
});

it("preserves parentheses and whitespace in uninitialized paths", () => {
  expect(parseSubmoduleEntries("-" + "a".repeat(40) + " vendor/lib (old) ")).toEqual([
    { path: "vendor/lib (old) ", state: "uninitialized" },
  ]);
});
it("accepts SHA-256 submodule status", () => {
  expect(parseSubmoduleEntries("-" + "a".repeat(64) + " vendor/lib")).toEqual([
    { path: "vendor/lib", state: "uninitialized" },
  ]);
});

describe("parseWorkingTreeChanges", () => {
  it("splits a file changed on both sides into a staged and an unstaged row", () => {
    const status = "1 MM N... 100644 100644 100644 aaa bbb src/a b.ts\0? new.txt\0";
    const staged = parseNumStatCounts("3\t1\tsrc/a b.ts\0");
    const unstaged = parseNumStatCounts("2\t0\tsrc/a b.ts\0");
    expect(parseWorkingTreeChanges(status, staged, unstaged)).toEqual([
      { path: "src/a b.ts", oldPath: undefined, status: "M", staged: true, additions: 3, deletions: 1, submodule: null },
      { path: "src/a b.ts", status: "M", staged: false, additions: 2, deletions: 0, submodule: null },
      { path: "new.txt", status: "U", staged: false, additions: null, deletions: null, submodule: null },
    ]);
  });

  it("keeps a rename's old path and marks a conflict", () => {
    const status = "2 R. N... 100644 100644 100644 aaa bbb R100 to.ts\0from.ts\0u UU N... 1 1 1 1 a b c both.ts\0";
    const changes = parseWorkingTreeChanges(status, parseNumStatCounts("1\t1\t\0from.ts\0to.ts\0"), new Map());
    expect(changes.map((c) => [c.path, c.oldPath, c.status, c.staged, c.additions])).toEqual([
      ["to.ts", "from.ts", "R", true, 1],
      ["both.ts", undefined, "C", false, null],
    ]);
  });
});

describe("parseUpstreams and parseRemotes", () => {
  it("maps tracking branches and prefers each remote's fetch URL", () => {
    expect(parseUpstreams("main\u001forigin/main\nlocal\u001f\n")).toEqual({ main: "origin/main" });
    expect(parseRemotes("origin\thttps://f (fetch)\norigin\thttps://p (push)\nup\tgit@x:y (push)\n")).toEqual({
      origin: "https://f",
      up: "git@x:y",
    });
  });
});

describe("parseAuthorIdentity", () => {
  it("takes the last level of each key, which is the one Git uses", () => {
    const out = [
      "global\tuser.name Ada Lovelace\r",
      "global\tuser.email ada@x.org",
      "local\tuser.email ada@work.org",
      ""
    ].join("\n");
    expect(parseAuthorIdentity(out)).toEqual({
      name: "Ada Lovelace",
      email: "ada@work.org",
      nameScope: "global",
      emailScope: "local"
    });
  });

  it("reports nothing set as empty values with no scope", () => {
    expect(parseAuthorIdentity("")).toEqual({ name: "", email: "", nameScope: null, emailScope: null });
  });
});
