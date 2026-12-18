import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  item: {
    backgroundColor: undefined as unknown,
    command: "",
    dispose: () => {},
    hide: () => {},
    name: "",
    show: () => {},
    text: "",
    tooltip: ""
  },
  shown: false,
  watched: [] as string[],
  changed: () => {}
}));

vi.mock("vscode", () => ({
  RelativePattern: class {
    constructor(
      public base: { fsPath: string },
      public pattern: string
    ) {}
  },
  StatusBarAlignment: { Left: 1 },
  ThemeColor: class {
    constructor(public id: string) {}
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  commands: { registerCommand: () => ({ dispose: () => {} }) },
  l10n: { t: (message: string) => message },
  window: { createStatusBarItem: () => mock.item },
  workspace: {
    createFileSystemWatcher: (glob: { base: { fsPath: string }; pattern: string }) => {
      mock.watched.push(`${glob.base.fsPath}/${glob.pattern}`);
      return {
        dispose: () => {},
        onDidChange: (listener: () => void) => (mock.changed = listener),
        onDidCreate: () => {},
        onDidDelete: () => {}
      };
    }
  }
}));

import { AgentStatusItem } from "@/ai/agentStatusItem";

const work = {
  format: 1,
  task: "Fix the review",
  state: "working",
  updatedAt: new Date().toISOString(),
  agent: "Codex"
};

describe("AgentStatusItem", () => {
  let root: string;
  let item: AgentStatusItem | null = null;

  const repo = (name: string) => path.join(root, name);
  const file = (name: string) => path.join(repo(name), ".transparent-agent", "progress.json");
  const report = (name: string, progress: object) => {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), JSON.stringify(progress));
  };

  /** An item that follows the repository "one". */
  function setUp(showStatusBarItem = true) {
    const listeners: Array<(status: { repo: string }) => void> = [];
    const monitor = {
      getStatus: () => ({ repo: repo("one") }),
      onDidChangeStatus: (listener: (status: { repo: string }) => void) => {
        listeners.push(listener);
        return { dispose: () => true };
      }
    };
    item = new AgentStatusItem(monitor as never, { showStatusBarItem: () => showStatusBarItem });
    return { select: (name: string) => listeners[0]({ repo: repo(name) }) };
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "agent-status-"));
    mock.shown = false;
    mock.watched.length = 0;
    mock.item.show = () => (mock.shown = true);
    mock.item.hide = () => (mock.shown = false);
  });

  afterEach(() => {
    item?.dispose();
    item = null;
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("is absent until an agent reports, and again once it finished", async () => {
    setUp();
    expect(mock.shown).toBe(false);

    report("one", work);
    mock.changed();
    await vi.waitFor(() => expect(mock.shown).toBe(true));
    expect(mock.item.text).toBe("$(sparkle) Codex: Fix the review");
    expect(mock.item.backgroundColor).toBeUndefined();
    expect(item!.current().files["progress.json"]).toBe(JSON.stringify(work));

    fs.rmSync(file("one"));
    mock.changed();
    await vi.waitFor(() => expect(mock.shown).toBe(false));
  });

  it("stands out while the agent waits for a person", async () => {
    const plan = [{ name: "Read", state: "done" }];
    report("one", { ...work, state: "waiting", waitingFor: ["Keep the cookie?"], plan });
    setUp();
    await vi.waitFor(() => expect(mock.item.text).toContain("waiting for you"));
    expect(mock.item.backgroundColor).toEqual({ id: "statusBarItem.warningBackground" });
    expect(mock.item.tooltip).toMatch(
      /^Waiting for you: Keep the cookie\?\nUpdated: .+\n\nClick to see the whole progress$/
    );
  });

  it("follows the active repository and forgets the work of the last one", async () => {
    report("one", work);
    report("two", { ...work, task: "Write the docs" });
    const { select } = setUp();
    await vi.waitFor(() => expect(mock.shown).toBe(true));

    select("two");
    expect(mock.shown).toBe(false);
    select("two");
    await vi.waitFor(() => expect(mock.item.text).toContain("Write the docs"));
    expect(mock.watched).toEqual([
      `${repo("one")}/.transparent-agent/progress*.json`,
      `${repo("one")}/AGENTS.md`,
      `${repo("two")}/.transparent-agent/progress*.json`,
      `${repo("two")}/AGENTS.md`
    ]);
  });

  it("stays hidden when the status bar items are turned off", async () => {
    report("one", work);
    setUp(false);
    await vi.waitFor(() => expect(item!.current().files["progress.json"]).toBeDefined());
    expect(mock.shown).toBe(false);
  });
});
