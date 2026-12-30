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

import type { AiRequest } from "@/ai/bonesAi";
import { createAiCommands } from "@/ai/workspaceCommands";

const NAMES = ["commits", "transparent-agent"];

/** A fake `BonesAi` whose workspace has `placed`, and which keeps edited skills. */
function fakeBonesAi(placed: string[], options: { edited?: boolean; error?: string } = {}) {
  const calls: Array<{ request: AiRequest; workspace: string }> = [];
  const perform = (request: AiRequest, workspace: string): Promise<AiAnswer> => {
    const entry = { target: "workspace", servers: [] };
    if (request.action === "inspect") {
      const installed = NAMES.map((plugin) => ({
        ...entry,
        plugin,
        skills: [{ name: plugin, state: placed.includes(plugin) ? "current" : "missing" }]
      }));
      return Promise.resolve({ installed });
    }
    calls.push({ request, workspace });
    const keeps = options.edited === true && !request.overwriteEdited && !request.removeEdited;
    const skills = [{ name: "commits-app", action: keeps ? "kept-edited" : "updated" }];
    const changed = [{ ...entry, plugin: "commits", skills, error: options.error }];
    return Promise.resolve({ changed });
  };
  const commands = createAiCommands({
    perform,
    plugins: () => new Map(NAMES.map((name) => [name, `/ext/${name}`]))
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

    expect(calls).toEqual([
      {
        request: {
          action: "install",
          plugins: NAMES,
          targets: ["workspace"],
          method: "copy",
          overwriteEdited: false
        },
        workspace: "/work"
      }
    ]);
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
    expect(replaced.calls[1]).toEqual({
      request: {
        action: "install",
        plugins: NAMES,
        targets: ["workspace"],
        method: "copy",
        overwriteEdited: true
      },
      workspace: "/work"
    });
  });

  it("removes every skill, and does nothing in a workspace without any", async () => {
    const some = fakeBonesAi(["commits"]);
    await some.commands.removeAiSupport();
    expect(some.calls).toEqual([
      {
        request: {
          action: "uninstall",
          plugins: NAMES,
          targets: ["workspace"],
          removeEdited: false
        },
        workspace: "/work"
      }
    ]);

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
