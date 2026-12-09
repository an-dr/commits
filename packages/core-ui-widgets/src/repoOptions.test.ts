import { beforeAll, describe, expect, it } from "vitest";

import { repoDropdownOptions } from "./repoOptions";

beforeAll(() => {
  (globalThis as Record<string, unknown>).l10n = {
    submodulesUninitialized: "not initialized",
    submodulesOutOfDate: "out of date",
    submodulesConflicted: "conflicted"
  };
});

describe("repoDropdownOptions", () => {
  it("nests submodules under their parent and marks those needing attention", () => {
    const options = repoDropdownOptions({
      "/w/b": { columnWidths: null },
      "/w/a/lib": { columnWidths: null, submodule: "outOfDate" },
      "/w/a": { columnWidths: null }
    });
    expect(options.map((o) => [o.name, o.depth])).toEqual([
      ["a", 0],
      ["lib", 1],
      ["b", 0]
    ]);
    expect(options[1].badge).toEqual({ text: "out of date", kind: "warning" });
    expect(options[0].badge).toBeUndefined();
  });

  it("trusts a depth the host states over path containment", () => {
    const options = repoDropdownOptions({
      "/w/a": { columnWidths: null, depth: 0 },
      "/w/a/nested": { columnWidths: null, depth: 0 }
    });
    expect(options.map((o) => o.depth)).toEqual([0, 0]);
  });
});
