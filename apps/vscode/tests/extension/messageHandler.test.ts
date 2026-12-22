import type { GitCommand, GitOutput } from "@an-dr/commits-core-backend/gitClient";
import type { RequestMessage, ResponseMessage } from "@an-dr/commits-core-protocol/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { registerMessageHandlers } from "@/extension/messageHandler";

const utilityMocks = vi.hoisted(() => ({
  archive: vi.fn(),
  getRelativeTimeDiff: vi.fn(),
  openExtensionSettings: vi.fn(),
  openExternalUrl: vi.fn(),
  openFile: vi.fn(),
  viewFileAtRevision: vi.fn(),
  viewScm: vi.fn(),
  viewSubmoduleDiff: vi.fn()
}));

vi.mock("@/utils", () => utilityMocks);

const printed = (stdout: string): GitOutput => ({
  exitCode: 0,
  stdout,
  stderr: "",
  failure: null
});

function createHarness() {
  const handlers = new Map<string, (message: RequestMessage) => void | Promise<void>>();
  const post = vi.fn<(message: ResponseMessage) => void>();
  const bridge = {
    onMessage: (command: string, handler: (message: RequestMessage) => void | Promise<void>) => {
      handlers.set(command, handler);
    },
    post
  };
  const order: string[] = [];
  const gitStatusMonitor = { selectRepo: vi.fn(() => order.push("monitor")) };
  const onViewSelectedRepo = vi.fn(() => order.push("view"));
  const run = vi.fn(async (_command: GitCommand) => printed(""));
  const gitClient = { setRepo: vi.fn(), getRepo: () => "/repo", run };
  const repoFileWatcher = { start: vi.fn() };
  const runRemoteOperation = vi.fn(async (): Promise<string | null> => null);
  registerMessageHandlers(bridge as never, {
    config: {
      gitPath: () => "git-custom",
      dateType: () => "Author Date",
      showUncommittedChanges: () => true
    } as never,
    gitClient: gitClient as never,
    dataSource: {} as never,
    gitStatusMonitor: gitStatusMonitor as never,
    repoManager: {} as never,
    extensionState: {} as never,
    avatarManager: {} as never,
    repoFileWatcher: repoFileWatcher as never,
    runRemoteOperation,
    onViewSelectedRepo
  });
  return {
    onViewSelectedRepo,
    order,
    gitStatusMonitor,
    handlers,
    post,
    run,
    runRemoteOperation
  };
}

const compare = (toHash: string) =>
  ({ command: "commitComparison", repo: "/repo", fromHash: "abcd", toHash }) as const;

describe("registerMessageHandlers queries", () => {
  it("posts the core's reply as it is", async () => {
    const { handlers, post, run } = createHarness();
    run.mockImplementation(async ({ args }) =>
      printed(args.includes("--numstat") ? "1\t0\tf\0" : "M\0f\0")
    );

    await handlers.get("commitComparison")!(compare("ef01"));

    expect(post).toHaveBeenCalledExactlyOnceWith({
      command: "commitComparison",
      fileChanges: [{ oldFilePath: "f", newFilePath: "f", type: "M", additions: 1, deletions: 0 }],
      error: null
    });
  });

  it("drops an answer that a newer request overtook", async () => {
    const { handlers, post, run } = createHarness();
    const gate: { open?: () => void } = {};
    const waiting = new Promise<void>((resolve) => {
      gate.open = resolve;
    });
    run.mockImplementation(async ({ args }) => {
      if (args.includes("0001")) {
        await waiting;
      }
      return printed(args.includes("--numstat") ? "" : `A\0${args.at(-2)}\0`);
    });

    const first = handlers.get("commitComparison")!(compare("0001"));
    await handlers.get("commitComparison")!(compare("0002"));
    gate.open?.();
    await first;

    expect(post).toHaveBeenCalledOnce();
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ fileChanges: [expect.objectContaining({ newFilePath: "0002" })] })
    );
  });
});

describe("registerMessageHandlers utility actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("routes external URLs through the extension utility and posts the result", async () => {
    utilityMocks.openExternalUrl.mockResolvedValue("blocked");
    const { handlers, post } = createHarness();

    await handlers.get("openExternalUrl")!({
      command: "openExternalUrl",
      url: "https://example.test",
      type: "documentation"
    });

    expect(utilityMocks.openExternalUrl).toHaveBeenCalledWith(
      "https://example.test",
      "documentation"
    );
    expect(post).toHaveBeenCalledWith({
      command: "openExternalUrl",
      error: "blocked"
    });
  });

  it("formats relative time through the same live message surface", async () => {
    utilityMocks.getRelativeTimeDiff.mockReturnValue("3 minutes ago");
    const { handlers, post } = createHarness();

    await handlers.get("getRelativeTimeDiff")!({
      command: "getRelativeTimeDiff",
      unixTimestamp: 1_000
    });

    expect(utilityMocks.getRelativeTimeDiff).toHaveBeenCalledWith(1_000);
    expect(post).toHaveBeenCalledWith({
      command: "getRelativeTimeDiff",
      value: "3 minutes ago"
    });
  });

  it("publishes repository selection to the status monitor", async () => {
    const { gitStatusMonitor, handlers } = createHarness();

    await handlers.get("selectRepo")!({
      command: "selectRepo",
      repo: "C:/repo"
    });

    expect(gitStatusMonitor.selectRepo).toHaveBeenCalledWith("C:/repo");
  });

  it("tells its view's owner about a selection before the status monitor", async () => {
    // The owner records the view's own choice first, so the status change the
    // monitor then publishes is not echoed back to the view that made it.
    const { handlers, onViewSelectedRepo, order } = createHarness();

    await handlers.get("selectRepo")!({ command: "selectRepo", repo: "C:/repo" });

    expect(onViewSelectedRepo).toHaveBeenCalledWith("C:/repo");
    expect(order).toEqual(["view", "monitor"]);
  });
  it.each(["fetch", "pull", "push"])("runs the %s toolbar operation", async (operation) => {
    const { handlers, runRemoteOperation } = createHarness();

    await handlers.get("remoteOperation")!({
      command: "remoteOperation",
      operation
    } as never);

    expect(runRemoteOperation).toHaveBeenCalledWith(operation);
  });

  it("ignores an operation it has no handler for", async () => {
    // The name selects a handler to invoke, and the type is erased over the
    // message port, so an unknown value must not reach the command table.
    const { handlers, runRemoteOperation } = createHarness();

    await handlers.get("remoteOperation")!({
      command: "remoteOperation",
      operation: "reset --hard"
    } as never);

    expect(runRemoteOperation).not.toHaveBeenCalled();
  });

  it("runs no action before a repository is selected", async () => {
    const { handlers, post } = createHarness();

    await handlers.get("stageFiles")!({ command: "stageFiles", repo: "", files: ["a"] });

    expect(post).toHaveBeenCalledWith({
      command: "stageFiles",
      status: "No repository is selected."
    });
  });
});
