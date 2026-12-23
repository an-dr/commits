import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./settings-schema";
import { createViewState } from "./settings";

describe("standalone settings bridge", () => {
  it("maps extension keys into the shared view before it mounts", () => {
    const state = createViewState({
      ...DEFAULT_SETTINGS,
      core: {
        ...DEFAULT_SETTINGS.core,
        "commits.uiDensity": "Compact",
        "commits.keyboardShortcut.refresh": "UNASSIGNED",
        "commits.initialLoadCommits": 900,
      },
    });

    expect(state).toMatchObject({ uiDensity: "Compact", refreshShortcutKey: null, initialLoadCommits: 900 });
  });

  it("replaces a number of commits that the graph cannot load", () => {
    for (const wrong of [-1, 0, 0.5, "300", null]) {
      const core = { ...DEFAULT_SETTINGS.core, "commits.initialLoadCommits": wrong, "commits.loadMoreCommits": wrong };
      expect(createViewState({ ...DEFAULT_SETTINGS, core })).toMatchObject({ initialLoadCommits: 300, loadMoreCommits: 100 });
    }
  });

  it("carries the configured tools, which is how the toolbar learns about them", () => {
    const tools = [
      { name: "VS Code", command: "code", openArgs: ["{repo}"], diffArgs: ["--diff", "{left}", "{right}"] },
    ];

    const state = createViewState({ ...DEFAULT_SETTINGS, app: { ...DEFAULT_SETTINGS.app, tools } });

    expect(state.tools).toEqual(tools);
  });
});
