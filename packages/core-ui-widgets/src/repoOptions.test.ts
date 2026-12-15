import { beforeAll, describe, expect, it } from "vitest";

import { repoDropdownOptions } from "./repoOptions";
import { setLocalizedStrings } from "./strings";
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";

beforeAll(() => {
  setLocalizedStrings({
    submodulesUninitialized: "not initialized",
    submodulesOutOfDate: "out of date",
    submodulesConflicted: "conflicted"
  } as LocalizedStrings);
});

describe("repoDropdownOptions", () => {
  it("nests submodules under their parent without status badges", () => {
    const options = repoDropdownOptions({
      "/w/b": {},
      "/w/a/lib": { submodule: "outOfDate" },
      "/w/a": {}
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
      "/w/a": { depth: 0 },
      "/w/a/nested": { depth: 0 }
    });
    expect(options.map((o) => o.depth)).toEqual([0, 0]);
  });

  it("extracts folder names and nesting for Windows backslash paths", () => {
    const options = repoDropdownOptions({
      "C:\\00_Code\\dev-suite": {},
      "C:\\00_Code\\dev-suite\\agents": {},
      "C:\\00_Code\\dev-suite/commits": {}
    });
    expect(options.map((o) => [o.name, o.depth, o.value])).toEqual([
      ["dev-suite", 0, "C:\\00_Code\\dev-suite"],
      ["agents", 1, "C:\\00_Code\\dev-suite\\agents"],
      ["commits", 1, "C:\\00_Code\\dev-suite/commits"]
    ]);
  });
});
