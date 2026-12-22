import { describe, expect, it } from "vitest";
import {
  CORE_SETTING_DEFINITIONS,
  DEFAULT_SETTINGS,
  toolPreset,
  VS_CODE_TOOL,
  withCoreSetting,
} from "./settings-schema";

describe("settings document", () => {
  it("names each setting after the products that use it", () => {
    const keys = CORE_SETTING_DEFINITIONS.map(({ key }) => key);
    expect(keys).toContain("commits.dateType");
    expect(keys).toContain("commits.vsc.logLevel");
    expect(DEFAULT_SETTINGS.core["commits.loadMoreCommits"]).toBe(100);
  });

  it("changes one setting under the key the host reads", () => {
    const columns = { Diff: false, Committed: true, ID: true };
    const changed = withCoreSetting(DEFAULT_SETTINGS, "repository.commits.columnVisibility", columns);
    expect(changed.core).toEqual({
      ...DEFAULT_SETTINGS.core,
      "commits.repository.commits.columnVisibility": columns,
    });
  });

  it("tells the VS Code preset from an edited tool", () => {
    expect(toolPreset(undefined)).toBe("none");
    expect(toolPreset({ ...VS_CODE_TOOL })).toBe("vscode");
    expect(toolPreset({ name: "Meld", command: "meld", openArgs: [], diffArgs: ["{left}"] })).toBe("custom");
    // Same program, different arguments: no longer the preset, or choosing it
    // again would quietly overwrite what the user changed.
    expect(toolPreset({ ...VS_CODE_TOOL, openArgs: ["-n", "{repo}"] })).toBe("custom");
  });
});
