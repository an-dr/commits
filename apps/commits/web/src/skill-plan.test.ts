import { describe, expect, it } from "vitest";

import {
  describeState,
  initialTools,
  planRequests,
  reportChanges,
} from "./skill-plan";
import type { InspectedPlugin, SkillOffer } from "@an-dr/commits-core-protocol/aiSetup";

const offer: SkillOffer = {
  plugins: ["commits", "transparent-agent"].map((name) => ({ name, version: "1.0.0", description: name })),
  tools: [
    { id: "claude", name: "Claude Code", present: true },
    { id: "codex", name: "Codex", present: true },
    { id: "copilot", name: "GitHub Copilot CLI", present: false },
  ],
};

function found(plugin: string, target: string, state: string): InspectedPlugin {
  return { plugin, target, skills: [{ name: `${plugin}-skill`, state }], servers: [] };
}

describe("initialTools", () => {
  it("ticks every tool present in a new installation", () => {
    expect(initialTools(offer, [found("commits", "claude", "missing")], true)).toEqual(["claude", "codex"]);
  });

  it("ticks nothing in an installed app whose user has no skills", () => {
    expect(initialTools(offer, [found("commits", "claude", "missing")], false)).toEqual([]);
  });

  it("ticks the tools that have skills, and not those where only a name is taken", () => {
    const state = [found("transparent-agent", "codex", "outdated"), found("commits", "claude", "foreign")];
    expect(initialTools(offer, state, true)).toEqual(["codex"]);
  });
});

describe("planRequests", () => {
  const plugins = ["commits", "transparent-agent"];

  it("gives the ticked tools every skill and takes them from the others", () => {
    const state = [found("commits", "claude", "current"), found("commits", "codex", "edited")];
    expect(planRequests(["claude"], offer, state, false)).toEqual([
      { action: "uninstall", plugins, targets: ["codex"], removeEdited: false },
      { action: "install", plugins, targets: ["claude"], method: "copy", overwriteEdited: false },
    ]);
  });

  it("asks for nothing when nothing is ticked or installed", () => {
    expect(planRequests([], offer, [found("commits", "claude", "missing")], false)).toEqual([]);
  });
});

describe("describeState", () => {
  it("says what needs attention before what does not, and nothing without skills", () => {
    const state = [
      found("commits", "claude", "current"),
      found("transparent-agent", "claude", "current"),
      found("commits", "codex", "current"),
      found("transparent-agent", "codex", "edited"),
      found("commits", "copilot", "missing"),
    ];
    expect(["claude", "codex", "copilot"].map((tool) => describeState(tool, state))).toEqual(["Installed", "Edited by you", ""]);
  });

  it("calls a tool that lacks some of the skills outdated", () => {
    const state = [found("commits", "claude", "current"), found("transparent-agent", "claude", "missing")];
    expect(describeState("claude", state)).toBe("Outdated");
  });
});

describe("reportChanges", () => {
  it("counts what was done and names what was not", () => {
    const report = reportChanges(
      [
        {
          changed: [
            { plugin: "commits", target: "claude", skills: [{ name: "a", action: "installed" }], servers: [] },
            { plugin: "commits", target: "codex", skills: [{ name: "a", action: "kept-edited" }], servers: [] },
            { plugin: "transparent-agent", target: "codex", skills: [], servers: [], error: "disk full" },
          ],
        },
        { error: "stopped" },
      ],
      offer,
    );
    expect(report).toEqual({
      summary: "AI skills: 1 installed.",
      problems: ["a in Codex: kept, because you edited it", "transparent-agent in Codex: disk full", "stopped"],
    });
  });

  it("says so when everything already was as asked", () => {
    const entry = { plugin: "commits", target: "claude", skills: [{ name: "a", action: "unchanged" }], servers: [] };
    expect(reportChanges([{ changed: [entry] }], offer)).toEqual({ summary: "AI skills are up to date.", problems: [] });
  });
});
