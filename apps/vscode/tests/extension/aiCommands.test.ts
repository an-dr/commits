import type { AiAnswer } from "@an-dr/commits-core-protocol/aiSetup";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  folders: [{ uri: { fsPath: "/work" } }] as Array<{ uri: { fsPath: string } }>,
  showError: vi.fn(() => Promise.resolve()),
  showInformationMessage: vi.fn(() => Promise.resolve(undefined)),
  showWarningMessage: vi.fn()
}));

vi.mock("vscode", () => ({
  l10n: {
    t: (message: string, ...args: unknown[]) =>
      message.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]))
  },
  window: {
    showInformationMessage: mock.showInformationMessage,
    showWarningMessage: mock.showWarningMessage
  },
  workspace: {
    get workspaceFolders() {
      return mock.folders;
    }
  }
}));
vi.mock("@/utils", () => ({ showErrorMessage: mock.showError }));

import { createAiCommands } from "@/ai/workspaceCommands";

const NAMES = ["commits", "transparent-agent"];
const SKILLS = NAMES.flatMap((name) => ["--plugin", `/ext/${name}`]);
const ALL = [...SKILLS, "--target", "workspace", "--workspace", "/work"];

/** A `bones-ai` whose workspace has `placed`, and which keeps edited skills. */
function fakeBonesAi(placed: string[], options: { edited?: boolean; error?: string } = {}) {
  const calls: string[][] = [];
  const run = (args: readonly string[]): Promise<AiAnswer> => {
    const entry = { target: "workspace", servers: [] };
    if (args[0] === "inspect") {
      const installed = NAMES.map((plugin) => ({
        ...entry,
        plugin,
        skills: [{ name: plugin, state: placed.includes(plugin) ? "current" : "missing" }]
      }));
      return Promise.resolve({ installed });
    }
    calls.push([...args]);
    const keeps = options.edited === true && !args.some((arg) => arg.endsWith("-edited"));
    const skills = [{ name: "commits-app", action: keeps ? "kept-edited" : "updated" }];
    const changed = [{ ...entry, plugin: "commits", skills, error: options.error }];
    return Promise.resolve({ changed });
  };
  const commands = createAiCommands({
    run,
    plugins: () => new Map(NAMES.map((name) => [name, `/ext/${name}`])),
    unavailable: () => null
  });
  return { calls, commands };
}

describe("AI support commands", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mock.folders = [{ uri: { fsPath: "/work" } }];
  });

  it("adds every skill, to the workspace only", async () => {
    const { calls, commands } = fakeBonesAi([]);

    await commands.addAiSupport();

    expect(calls).toEqual([["install", ...ALL]]);
    expect(mock.showError).not.toHaveBeenCalled();
  });

  it("replaces edited skills only when told to", async () => {
    const kept = fakeBonesAi([], { edited: true });
    mock.showWarningMessage.mockResolvedValueOnce(undefined);
    await kept.commands.addAiSupport();
    expect(kept.calls).toHaveLength(1);

    const replaced = fakeBonesAi([], { edited: true });
    mock.showWarningMessage.mockResolvedValueOnce("Replace Them");
    await replaced.commands.addAiSupport();
    expect(replaced.calls[1]).toEqual(["install", ...ALL, "--overwrite-edited"]);
  });

  it("removes every skill, and does nothing in a workspace without any", async () => {
    const some = fakeBonesAi(["commits"]);
    await some.commands.removeAiSupport();
    expect(some.calls).toEqual([["uninstall", ...ALL]]);

    const none = fakeBonesAi([]);
    await none.commands.removeAiSupport();
    expect(none.calls).toEqual([]);
  });

  it("says what failed instead of reporting success", async () => {
    await fakeBonesAi([], { error: "AGENTS.md is read-only" }).commands.addAiSupport();

    expect(mock.showError).toHaveBeenCalledWith(
      "The AI support was not changed completely: AGENTS.md is read-only"
    );
    expect(mock.showInformationMessage).not.toHaveBeenCalled();
  });

  it("explains a missing folder", async () => {
    mock.folders = [];
    await fakeBonesAi([]).commands.addAiSupport();
    expect(mock.showError).toHaveBeenCalledWith("Open a folder first: AI support is added to it.");
  });
});
