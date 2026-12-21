import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import { describe, expect, it } from "vitest";

import { groupItems, viewAgentProgress, type AgentWork } from "@an-dr/commits-core-protocol/agentProgress";

const l10n = createLocalizedStrings((text) => text);
const now = new Date("2026-12-15T16:50:00Z");
const work: AgentWork = {
  task: "Sort the wallpapers",
  state: "working",
  updatedAt: "2026-12-15T16:45:00Z",
  agent: "Claude Code",
  plan: [
    { name: "Reading", state: "done" },
    { name: "Sorting", state: "current" },
    { name: "Cleaning", state: "next" },
  ],
  stale: false,
};

describe("viewAgentProgress", () => {
  it("shows nothing when no work is running", () => {
    expect(viewAgentProgress({ progress: null }, now, l10n)).toBeNull();
    expect(viewAgentProgress({}, now, l10n)).toBeNull();
  });

  it("names the agent and the current part of its plan, or the task without one", () => {
    expect(viewAgentProgress({ progress: work }, now, l10n)).toEqual({
      tone: "working",
      line: "Claude Code: Sorting 2/3",
      counter: "2/3",
      details: [{ name: "Updated", value: "5 min ago" }],
    });
    const bare = { ...work, agent: undefined, plan: undefined };
    expect(viewAgentProgress({ progress: bare }, now, l10n)?.line).toBe("AI agent: Sort the wallpapers");
  });

  it("says when the agent waits, and for what", () => {
    const waiting: AgentWork = { ...work, state: "waiting", waitingFor: ["Which folder?", "Which colour?"] };
    const view = viewAgentProgress({ progress: waiting }, now, l10n);
    expect(view?.tone).toBe("waiting");
    expect(view?.line).toBe("Claude Code: Sorting 2/3, waiting for you");
    expect(view?.details).toContainEqual({ name: "Waiting for you", value: "Which folder?\nWhich colour?" });
  });

  it("leaves what can be long to the progress view", () => {
    const more: AgentWork = {
      ...work,
      step: "Comparing colours",
      doneWhen: ["Every folder has one colour"],
      decisions: [{ text: "Copy instead of move" }],
      extensions: [{ name: "photo-sorter", title: "Colours", items: ["By hue"] }],
    };
    expect(viewAgentProgress({ progress: more }, now, l10n)?.details).toEqual([
      { name: "Now", value: "Comparing colours" },
      { name: "Updated", value: "5 min ago" },
    ]);
  });

  it("shows stale work with its age", () => {
    const stale: AgentWork = { ...work, updatedAt: "2026-12-15T13:00:00Z", stale: true };
    const view = viewAgentProgress({ progress: stale }, now, l10n);
    expect(view?.tone).toBe("stale");
    expect(view?.line).toBe("Claude Code: Sorting 2/3, last heard 3 h ago");
  });

  it("says so when the file cannot be read", () => {
    expect(viewAgentProgress({ error: "has format 2" }, now, l10n)).toEqual({
      tone: "unreadable",
      line: "AI progress cannot be read",
      counter: "",
      details: [{ name: "Problem", value: "has format 2" }],
    });
  });
});

describe("groupItems", () => {
  it("puts neighbours with the same label together, in their order", () => {
    const items = ["By hue", { label: "Blue", text: "sky" }, { label: "Blue", text: "sea" }, { label: "Green", text: "wood" }];
    expect(groupItems(items)).toEqual([
      { label: null, texts: ["By hue"] },
      { label: "Blue", texts: ["sky", "sea"] },
      { label: "Green", texts: ["wood"] },
    ]);
  });
});
