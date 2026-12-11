import { describe, expect, it } from "vitest";
import { stepHistory, stepVisibleRow } from "./commitSelection";

describe("stepVisibleRow", () => {
  const rows = ["*", "c1", "c2", "c3"];

  it("starts at the first visible row when nothing is active", () => {
    expect(stepVisibleRow(rows, null, 1)).toBe("*");
    expect(stepVisibleRow(rows, null, -1)).toBe("*");
  });

  it("steps down and up across visible rows and clamps at both ends", () => {
    expect(stepVisibleRow(rows, "*", 1)).toBe("c1");
    expect(stepVisibleRow(rows, "c1", 1)).toBe("c2");
    expect(stepVisibleRow(rows, "c3", 1)).toBe("c3");
    expect(stepVisibleRow(rows, "c1", -1)).toBe("*");
    expect(stepVisibleRow(rows, "*", -1)).toBe("*");
  });

  it("returns null when no rows are visible", () => {
    expect(stepVisibleRow([], "c1", 1)).toBeNull();
  });
});

describe("stepHistory", () => {
  // Newest first: m merges side branch s1 into main a; b is a later branch off a.
  //   head -> m (a, s1)   b (a)   s1 (a)   a (r)   r ()
  const commits = [
    { hash: "m", parentHashes: ["a", "s1"] },
    { hash: "b", parentHashes: ["a"] },
    { hash: "s1", parentHashes: ["a"] },
    { hash: "a", parentHashes: ["r"] },
    { hash: "r", parentHashes: [] }
  ];

  it("steps to the first parent and stops at the root", () => {
    expect(stepHistory(commits, "m", "m", "parent")).toBe("a");
    expect(stepHistory(commits, "r", "m", "parent")).toBeNull();
  });

  it("prefers the child on the checked-out branch", () => {
    expect(stepHistory(commits, "a", "m", "child")).toBe("m");
    expect(stepHistory(commits, "a", "b", "child")).toBe("b");
  });

  it("falls back to the earliest child off the checked-out branch", () => {
    expect(stepHistory(commits, "a", null, "child")).toBe("s1");
    expect(stepHistory(commits, "m", "m", "child")).toBeNull();
  });

  it("returns null for an unknown commit", () => {
    expect(stepHistory(commits, "x", "m", "child")).toBeNull();
  });
});
