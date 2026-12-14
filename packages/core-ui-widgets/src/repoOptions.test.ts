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
  it("nests submodules under their parent without status badges", () => {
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
    expect(options[1].badge).toBeUndefined();
    expect(options[0].badge).toBeUndefined();
  });

  it("trusts a depth the host states over path containment", () => {
    const options = repoDropdownOptions({
      "/w/a": { columnWidths: null, depth: 0 },
      "/w/a/nested": { columnWidths: null, depth: 0 }
    });
    expect(options.map((o) => o.depth)).toEqual([0, 0]);
  });

  it("extracts folder names and nesting for Windows backslash paths", () => {
    const options = repoDropdownOptions({
      "C:\\00_Code\\dev-suite": { columnWidths: null },
      "C:\\00_Code\\dev-suite\\agents": { columnWidths: null },
      "C:\\00_Code\\dev-suite/commits": { columnWidths: null }
    });
    expect(options.map((o) => [o.name, o.depth, o.value])).toEqual([
      ["dev-suite", 0, "C:\\00_Code\\dev-suite"],
      ["agents", 1, "C:\\00_Code\\dev-suite\\agents"],
      ["commits", 1, "C:\\00_Code\\dev-suite/commits"]
    ]);
  });
});
