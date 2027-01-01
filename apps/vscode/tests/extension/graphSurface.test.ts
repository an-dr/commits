import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { attachGraphSurface, type GraphServices } from "@/extension/graphSurface";
import { ACTIONS } from "@/extension/messageHandler";
import { existingRepoPath } from "@/git/gitClient";

import { createWebviewStub } from "@tests/extension/__mocks__/vscode";

vi.mock("@/extension/webviewHtml", () => ({
  buildWebviewHtml: () => ({ html: `page ${++pages}`, isGraphLoaded: true })
}));

let pages = 0;
/** A folder that exists, as Git insists on. */
const repo = process.cwd();

/** A Commits tab that can be hidden and shown, with the services it reads. */
function createTab(
  kind?: "sidebar",
  onShowView?: () => void,
  lastActiveRepo: string | null = repo
) {
  const webview = createWebviewStub();
  let visible = true;
  let onVisibility: (() => void) | undefined;
  const disposable = { dispose: () => {} };
  const services = {
    config: { gitPath: () => "git" },
    extensionPath: "/ext",
    extensionState: { getLastActiveRepo: () => lastActiveRepo },
    avatarManager: { registerBridge: () => disposable },
    repoManager: {
      getRepos: () => ({ [repo]: {} }),
      onDidChangeRepos: () => disposable
    },
    gitStatusMonitor: {
      getStatus: () => ({ repo }),
      onDidChangeStatus: () => disposable,
      refreshStatus: () => {}
    },
    runRemoteOperation: async () => null,
    agentProgress: {
      current: () => ({ files: {} }),
      onDidChange: () => disposable,
      applyInstructions: async () => null
    }
  } as unknown as GraphServices;
  const surface = attachGraphSurface(
    {
      webview: webview as never,
      get visible() {
        return visible;
      },
      onDidChangeVisibility: (listener) => {
        onVisibility = listener;
        return disposable;
      },
      onDidDispose: () => disposable
    },
    services,
    kind,
    onShowView
  );
  return {
    surface,
    webview,
    show(next: boolean) {
      visible = next;
      onVisibility?.();
    },
    commands: () => webview.postedMessages.map((msg) => (msg as { command: string }).command)
  };
}

describe("the Commits tab when it is hidden and shown again", () => {
  it("rebuilds its page while it shows the graph", () => {
    const tab = createTab();
    const first = tab.webview.html;
    tab.show(false);
    tab.show(true);
    expect(tab.webview.html).not.toBe(first);
  });

  it("keeps its page while a review is open, and catches up", async () => {
    const tab = createTab();
    const first = tab.webview.html;
    await tab.webview.receiveMessage({
      command: "viewOpen",
      view: "review",
      open: true
    });
    tab.show(false);
    tab.show(true);
    expect(tab.webview.html).toBe(first);
    expect(tab.commands()).toEqual(["loadRepos", "refresh"]);

    await tab.webview.receiveMessage({
      command: "viewOpen",
      view: "review",
      open: false
    });
    tab.show(false);
    tab.show(true);
    expect(tab.webview.html).not.toBe(first);
  });

  it("asks for a view until the page has it", async () => {
    const tab = createTab();
    const asked = () => tab.webview.postedMessages.at(-1);
    const review = { command: "showView", view: "review", review: "r1" };
    tab.surface.show({ view: "review", review: "r1" });
    expect(asked()).toEqual(review);
    // A page that was still loading missed that, and asks once it runs.
    await tab.webview.receiveMessage({ command: "agentProgress" });
    expect(asked()).toEqual(review);
    await tab.webview.receiveMessage({ command: "agentProgress" });
    expect(asked()).toMatchObject({ command: "agentProgress" });

    tab.surface.show({ view: "progress" });
    await tab.webview.receiveMessage({ command: "viewOpen", view: "progress", open: true });
    await tab.webview.receiveMessage({ command: "agentProgress" });
    expect(asked()).toMatchObject({ command: "agentProgress" });
  });
});

describe("two views of one repository", () => {
  /** What the second view gets when a command ends in the first. No repository is selected, so nothing runs. */
  async function told(command: string) {
    const [first, second] = [createTab(), createTab("sidebar")];
    await first.webview.receiveMessage({ command, operation: "fetch" });
    expect(first.commands()).not.toContain("refresh");
    first.surface.dispose();
    second.surface.dispose();
    return second.commands();
  }

  it.each([...ACTIONS.filter((action) => action !== "setAuthorIdentity"), "remoteOperation"])(
    "refreshes the other one after %s",
    async (command) => {
      expect(await told(command)).toEqual(["refresh"]);
    }
  );

  it.each(["pullBranch", "deleteRemoteBranch", "submoduleUpdate"])(
    "counts %s among the actions",
    (command) => {
      expect(ACTIONS).toContain(command);
    }
  );

  it.each(["setAuthorIdentity", "viewOpen"])("leaves it alone after %s", async (command) => {
    expect(await told(command)).toEqual([]);
  });
});

describe("the sidebar", () => {
  it("passes on a view that the tab has to show", async () => {
    const onShowView = vi.fn();
    const sidebar = createTab("sidebar", onShowView);
    await sidebar.webview.receiveMessage({ command: "showView", view: "reviews" });
    expect(onShowView).toHaveBeenCalledWith({ view: "reviews" });
  });

  it("opens when the remembered last active repository no longer exists", () => {
    const missing = path.join(repo, "does-not-exist-commits-test");
    const sidebar = createTab("sidebar", undefined, missing);
    expect(sidebar.webview.html).toContain("page ");
    sidebar.surface.dispose();
  });
});

describe("existingRepoPath", () => {
  it("returns the path when it exists and falls back otherwise", () => {
    const missing = path.join(repo, "does-not-exist-commits-test");
    expect(existingRepoPath(repo, "fallback")).toBe(repo);
    expect(existingRepoPath(missing, "fallback")).toBe("fallback");
    expect(existingRepoPath(null, "fallback")).toBe("fallback");
  });
});
