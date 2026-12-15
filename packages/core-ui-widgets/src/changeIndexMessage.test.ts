import { describe, expect, it } from "vitest";
import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { changeIndexMessage } from "./changesCard";

const rename = (overrides: Partial<GitWorkingTreeChange>): GitWorkingTreeChange => ({
  path: "new",
  oldPath: "old",
  status: "R",
  staged: false,
  additions: 1,
  deletions: 0,
  submodule: null,
  ...overrides
});

describe("changeIndexMessage", () => {
  it("acts on both paths of a rename, so it never splits in two", () => {
    expect(changeIndexMessage("r", "stage", rename({})).files).toEqual(["old", "new"]);
    expect(changeIndexMessage("r", "unstage", rename({ staged: true })).files).toEqual(["old", "new"]);
    expect(changeIndexMessage("r", "discard", rename({}))).toEqual({
      command: "discardFiles", repo: "r", files: ["new"], untracked: true, renamedFrom: "old"
    });
  });

  it("stages and discards only the later edits of a staged rename", () => {
    const edited = rename({ staged: true, editedSinceStaged: true });
    expect(changeIndexMessage("r", "stage", edited).files).toEqual(["new"]);
    expect(changeIndexMessage("r", "discard", edited)).toEqual({
      command: "discardFiles", repo: "r", files: ["new"], untracked: false
    });
  });
});
