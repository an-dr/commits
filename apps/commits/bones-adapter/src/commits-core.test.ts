import { describe, expect, it } from "vitest";
import type { DesktopAction, GitResult, GitRun, LaunchRequest, NativeResult, OsAction, RepoOsAction, UpdaterAction } from "@commits/ipc/native";
import { CommitsCore } from "./commits-core";
import { isInBand } from "./request-ids";
import type { CommitsRepoStatus, HostPort, InstallStatus, LogLevel, PageSource, RepositorySource, RepositoryState, SettingsIoResult } from "./host/host-port";

class StubHost implements HostPort {
  readonly closed: string[] = [];
  readonly logs: Array<[LogLevel, string]> = [];
  readonly opened: Array<[string, PageSource]> = [];
  readonly sent: Array<[string, unknown]> = [];
  readonly topics: string[] = [];
  readonly osRequests: unknown[] = [];
  readonly gitRequests: GitRun[] = [];
  readonly healthRequests: GitRun[] = [];
  readonly updateRequests: Array<{ requestId: number; action: UpdaterAction | DesktopAction }> = [];
  readonly watchRequests: Array<{ requestId: number; action: "start" | "stop"; repository: string }> = [];
  /** How many git requests a helper has already answered, so it can resume. */
  answeredGitRequests = 0;
  readonly promptReplies: string[] = [];
  savedState: Uint8Array<ArrayBufferLike> = new Uint8Array();
  settingsBytes: Uint8Array<ArrayBufferLike> = new Uint8Array();
  settingsSaveError = "";
  paths: string[] = [];
  pageSource: PageSource = { kind: "url", value: "file:///commits/page.html" };
  commitsRepoStatusValue: CommitsRepoStatus =
    { ok: true, exists: false, path: "C:/commits/repo", parentPath: "C:/commits", error: "" };
  installStatusValue: InstallStatus = { ok: true, installed: true, registered: false, justUpdated: false, version: "0.2.0", error: "" };
  launchValue: LaunchRequest = { kind: "none" };

  closePanel(panel: string): void { this.closed.push(panel); }
  log(level: LogLevel, message: string): void { this.logs.push([level, message]); }
  openPanel(panel: string, source: PageSource): void { this.opened.push([panel, source]); }
  repositoryPaths(): readonly string[] { return this.paths; }
  loadPageSource(): PageSource { return this.pageSource; }
  loadSettings(): SettingsIoResult { return { ok: true, value: this.settingsBytes, error: "" }; }
  saveSettings(value: Uint8Array<ArrayBufferLike>): SettingsIoResult {
    if (this.settingsSaveError) return { ok: false, value: new Uint8Array(), error: this.settingsSaveError };
    this.settingsBytes = value;
    return { ok: true, value: new Uint8Array(), error: "" };
  }
  loadSavedState(): Uint8Array<ArrayBufferLike> { return this.savedState; }
  commitsRepoStatus(): CommitsRepoStatus { return this.commitsRepoStatusValue; }
  launchRequest(): LaunchRequest { return this.launchValue; }
  sources: RepositorySource[] = [];
  repositoryStateValue: RepositoryState = { exists: true, isRepo: true, operation: null };
  lastAppliedRequests: number[] = [];
  repositorySources(): readonly RepositorySource[] { return this.sources; }
  repositoryState(): RepositoryState { return this.repositoryStateValue; }
  requestLastApplied(requestId: number): void { this.lastAppliedRequests.push(requestId); }
  saveSavedState(value: Uint8Array<ArrayBufferLike>): void { this.savedState = value; }
  runGit(request: GitRun): void { (isInBand(request.requestId, "health") ? this.healthRequests : this.gitRequests).push(request); }
  respondPrompt(id: string, value: string): void { this.promptReplies.push(`${id}:${value}`); }
  requestOs(requestId: number, action: OsAction, value?: string): void {
    this.osRequests.push({ requestId, action, value });
  }
  // Both endpoints record into one list: the action names already say which
  // is which, and every assertion here is about what was asked for.
  requestRepoOs(requestId: number, action: RepoOsAction, value?: string): void {
    this.osRequests.push({ requestId, action, value });
  }
  // Upgrade and desktop requests share one list: the action names already
  // say which module was asked.
  requestUpdate(requestId: number, action: UpdaterAction): void {
    this.updateRequests.push({ requestId, action });
  }
  requestDesktop(requestId: number, action: DesktopAction): void {
    this.updateRequests.push({ requestId, action });
  }
  watchRepository(requestId: number, action: "start" | "stop", repository: string): void {
    this.watchRequests.push({ requestId, action, repository });
  }
  installStatus(): InstallStatus { return this.installStatusValue; }
  sendPageMessage(panel: string, message: unknown): void { this.sent.push([panel, message]); }
  subscribe(topic: string): void { this.topics.push(topic); }
}

function isLoadRepos(message: unknown): boolean {
  return typeof message === "object" && message !== null && (message as { command?: string }).command === "loadRepos";
}

function isRecentRepositories(message: unknown): boolean {
  return typeof message === "object" && message !== null
    && (message as { command?: string }).command === "standaloneRecentRepositories";
}

function isRepositoryRequired(message: unknown): boolean {
  return typeof message === "object" && message !== null
    && (message as { command?: string }).command === "standaloneRepositoryRequired";
}


/**
 * Starts the core and answers its boot-time update check with "nothing
 * newer", so a test about another updater action sees only its own requests.
 */
function bootPastUpdateCheck(core: CommitsCore, host: StubHost): void {
  core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
  const check = host.updateRequests.find((request) => request.action === "check");
  if (check !== undefined) {
    core.receiveUpgradeResult({ requestId: check.requestId, ok: true, available: false, fresh: false, version: "", error: "" });
  }
  host.updateRequests.length = 0;
}

describe("CommitsCore shared webview host", () => {
  it("applies handoff paths and ignores older sequences", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/B"], sequence: 2, theme: "dark" });
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/A"], sequence: 1 });
    expect(host.watchRequests.at(-1)?.repository).toBe("C:/B");
    expect(host.sent.some(([, value]) => (value as { command: string; lastActive?: string }).command === "standaloneRecentRepositories" && (value as { lastActive?: string }).lastActive === "C:/B")).toBe(true);
    expect(host.sent).toContainEqual(["main", { command: "standaloneSessionAppearance", kind: "none", theme: "dark" }]);
  });
  it("keeps only the newest handoff while the initial graph loads", () => {
    const host = new StubHost(); host.launchValue = { kind: "repository", paths: ["C:/A"], sequence: 0 };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/B"], sequence: 1 });
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/A", maxCommits: 300 }));
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/C"], sequence: 2 });
    expect(host.watchRequests.at(-1)?.repository).toBe("C:/A");
    for (const request of [...host.gitRequests]) core.receiveGitResult({ requestId: request.requestId, status: "completed", exitCode: 0, stdout: new Uint8Array(), stderr: new Uint8Array() });
    expect(host.watchRequests.at(-1)?.repository).toBe("C:/C");
    expect(host.watchRequests.some((request) => request.repository === "C:/B")).toBe(false);
  });
  it("registers through the desktop action after Bones installs successfully", () => {
    const host = new StubHost(); host.installStatusValue = { ...host.installStatusValue, installed: false };
    const core = new CommitsCore(host); bootPastUpdateCheck(core, host);
    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));
    const install = host.updateRequests.at(-1)!;
    core.receiveUpgradeResult({ requestId: install.requestId, ok: true, available: false, fresh: true, version: "", error: "" });
    expect(host.updateRequests.at(-1)).toMatchObject({ requestId: install.requestId, action: "register" });
    core.receiveDesktopResult({ requestId: install.requestId, ok: false, error: "denied" });
    expect(host.sent.some(([, value]) => (value as { message?: string }).message?.includes("registration failed: denied"))).toBe(true);
  });
  it("applies a new deep link when the repository is already open", () => {
    const host = new StubHost(); host.launchValue = { kind: "repository", paths: ["C:/A"], sequence: 0 };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/A", maxCommits: 300 }));
    for (const request of [...host.gitRequests]) core.receiveGitResult({ requestId: request.requestId, status: "completed", exitCode: 0, stdout: new Uint8Array(), stderr: new Uint8Array() });
    const requests = host.gitRequests.length;
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/A"], sequence: 1, commit: "abcd" });
    const navigation = host.gitRequests.slice(requests).filter((request) => request.args.includes("abcd^{commit}"));
    expect(navigation).toHaveLength(1);
    expect(navigation[0].args).toEqual(["rev-parse", "--verify", "--end-of-options", "abcd^{commit}"]);
  });
  it("searches no more history than the graph loads and names that limit", () => {
    const host = new StubHost(); host.launchValue = { kind: "repository", paths: ["C:/A"], sequence: 0 };
    host.settingsBytes = new TextEncoder().encode(JSON.stringify({ version: 3, core: {}, app: { navigationMaxCommits: 10_000 } }));
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    const answer = (stdout = ""): void => { for (const request of host.gitRequests.splice(0)) core.receiveGitResult({ requestId: request.requestId, status: "completed", exitCode: 0, stdout: new TextEncoder().encode(stdout), stderr: new Uint8Array() }); };
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/A", maxCommits: 300 }));
    answer();
    core.receiveLaunchRequest({ kind: "repository", paths: ["C:/A"], sequence: 1, commit: "abcd" });
    answer("abcd0000\n");
    const log = host.gitRequests.find((request) => request.args[0] === "log");
    expect(log?.args).toContain("--max-count=2001");
    answer();
    expect(host.sent.some(([, value]) => (value as { message?: string }).message === "Could not select abcd: outside the loaded history (limit 2000).")).toBe(true);
  });
  it("does not apply a rejected handoff's navigation on the next refresh", () => {
    const host = new StubHost(); host.launchValue = { kind: "repository", paths: ["C:/A"], sequence: 0 };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    const answer = (): void => { for (const request of host.gitRequests.splice(0)) core.receiveGitResult({ requestId: request.requestId, status: "completed", exitCode: 0, stdout: new Uint8Array(), stderr: new Uint8Array() }); };
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/A", maxCommits: 300 }));
    answer();
    core.receiveLaunchRequest({ kind: "rejected", reason: "nothing at C:/missing", sequence: 1, branch: "feature" });
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/A", maxCommits: 300 }));
    const refresh = [...host.gitRequests];
    answer();
    expect([...refresh, ...host.gitRequests].some((request) => request.args.some((arg) => arg.includes("feature")))).toBe(false);
    expect(host.sent.some(([, value]) => (value as { command?: string; message?: string }).command === "standaloneNotice")).toBe(true);
  });
  it("opens the shared graph page and subscribes to native results", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.start();

    expect(host.opened).toEqual([["main", { kind: "url", value: "file:///commits/page.html" }]]);
    expect(host.topics).toEqual([
      "web/*",
      "os/result",
      "repo-os/result",
      "os/prompt",
      "git/completed",
      "install/result",
      "launch/request",
      "repo/full-refresh",
      "repo/lightweight-refresh",
    ]);
  });

  it("boots the shared repository selector from host repositories", () => {
    const host = new StubHost();
    host.paths = ["C:\\repo"];
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "loadRepos",
      repos: { "C:/repo": { columnWidths: null, depth: 0 } },
      lastActiveRepo: "C:/repo",
    }]);
  });

  it("requests submodule status for the current repository when repos are sent", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    const request = host.gitRequests.find((candidate) => candidate.args[0] === "submodule");
    expect(request?.cwd).toBe("C:/repo");
    expect(request?.args).toEqual(["submodule", "status", "--recursive"]);
  });

  it("nests submodules of submodules under the repository that owns them", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    completeGit(host, core, "submodule", [
      " 7db87137f0bbec0c75a94ab93c7544764af84517 vendor/bones (abi-v1.0.0)",
      " 0200cd23a33886a189787b2845fc9834a0530587 vendor/bones/vendor/pubsub-bus (v3.1.0-1-g0200cd2)",
    ].join("\n"));

    expect(host.sent).toContainEqual(["main", {
      command: "loadRepos",
      repos: {
        "C:/repo": { columnWidths: null, depth: 0 },
        "C:/repo/vendor/bones": { columnWidths: null, depth: 1, submodule: "upToDate" },
        "C:/repo/vendor/bones/vendor/pubsub-bus": {
          columnWidths: null,
          depth: 2,
          submodule: "upToDate",
        },
      },
      lastActiveRepo: "C:/repo",
    }]);
  });

  it("requests submodule status for a repository's root only once", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "loadRepos" }));
    core.receivePageJson(JSON.stringify({ command: "loadRepos" }));

    expect(host.gitRequests.filter((request) => request.args[0] === "submodule")).toHaveLength(1);
  });

  it("leaves the repository list alone when the repository has no submodules", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    const lists = () => host.sent.filter(([, message]) => commandOf(message) === "loadRepos").length;
    const listsBefore = lists();

    completeGit(host, core, "submodule", "");

    expect(lists()).toBe(listsBefore);
  });

  it("answers the view with an empty list, which is what takes the banner down", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    completeGit(host, core, "submodule", "");

    expect(host.sent).toContainEqual([
      "main",
      { command: "submoduleStatus", repo: "C:/repo", submodules: [] },
    ]);
  });

  it("reports each submodule's state to the view", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    completeGit(host, core, "submodule", [
      "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/bones",
      "+e425e3d2f92c96d2146f83a1b23de235c75d1758 vendor/other (heads/main)",
    ].join("\n"));

    expect(host.sent).toContainEqual([
      "main",
      {
        command: "submoduleStatus",
        repo: "C:/repo",
        submodules: [
          { path: "vendor/bones", state: "uninitialized" },
          { path: "vendor/other", state: "outOfDate" },
        ],
      },
    ]);
  });

  it("marks an uninitialized submodule in the repository list", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    completeGit(host, core, "submodule", "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/bones");

    expect(host.sent).toContainEqual([
      "main",
      {
        command: "loadRepos",
        repos: {
          "C:/repo": { columnWidths: null, depth: 0 },
          "C:/repo/vendor/bones": { columnWidths: null, depth: 1, submodule: "uninitialized" },
        },
        lastActiveRepo: "C:/repo",
      },
    ]);
  });

  it("rescans on the view's status request, so an added submodule is noticed", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    completeGit(host, core, "submodule", "");

    core.receivePageJson(JSON.stringify({ command: "submoduleStatus" }));

    expect(host.gitRequests.filter((request) => request.args[0] === "submodule")).toHaveLength(2);
  });

  it("does not stack a second scan on one already running", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "submoduleStatus" }));
    core.receivePageJson(JSON.stringify({ command: "submoduleStatus" }));

    expect(host.gitRequests.filter((request) => request.args[0] === "submodule")).toHaveLength(1);
  });

  it("runs the recursive update in the root, even with a submodule row open", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    completeGit(host, core, "submodule", "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/bones");
    // The row the user picked is the uninitialized submodule itself, whose
    // folder holds no repository to run anything in.
    core.receivePageJson(
      JSON.stringify({ command: "selectRepo", repo: "C:/repo/vendor/bones" }),
    );

    core.receivePageJson(JSON.stringify({ command: "submoduleUpdate" }));

    const update = host.gitRequests.find((request) => request.args[1] === "update");
    expect(update?.cwd).toBe("C:/repo");
  });

  it("reports the root's submodules while a submodule row is open", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    completeGit(host, core, "submodule", "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/bones");
    core.receivePageJson(
      JSON.stringify({ command: "selectRepo", repo: "C:/repo/vendor/bones" }),
    );

    core.receivePageJson(JSON.stringify({ command: "submoduleStatus" }));

    expect(host.sent).toContainEqual([
      "main",
      {
        command: "submoduleStatus",
        repo: "C:/repo",
        submodules: [{ path: "vendor/bones", state: "uninitialized" }],
      },
    ]);
  });

  it("initializes and updates every submodule recursively, then rereads them", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    completeGit(host, core, "submodule", "-6d769aa0f01d86acd112cf59869bfbc5f79abd1d vendor/bones");

    core.receivePageJson(JSON.stringify({ command: "submoduleUpdate" }));
    const update = host.gitRequests.find((request) => request.args[1] === "update");
    expect(update?.args).toEqual(["submodule", "update", "--init", "--recursive"]);

    const scansBefore = host.gitRequests.filter((request) => request.args[1] === "status").length;
    // The update is the second Git run of this test: the scan above was the first.
    completeGitAt(host, core, 1, "");

    expect(host.sent).toContainEqual(["main", { command: "submoduleUpdate", status: null }]);
    // The update changed what the scan above reported, so it is rerun rather
    // than the old answer being kept.
    expect(host.gitRequests.filter((request) => request.args[1] === "status").length).toBe(
      scansBefore + 1,
    );
  });

  it("opens every repository a chosen folder holds and selects the first", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/code" }));
    expect(host.osRequests).toContainEqual({ requestId: 50_000, action: "find-repositories", value: "C:/code" });
    completeFindRepositories(host, core, ["C:/code/alpha", "C:/code/beta"]);

    expect(host.sent).toContainEqual(["main", {
      command: "loadRepos",
      repos: {
        "C:/code/alpha": { columnWidths: null, depth: 0 },
        "C:/code/beta": { columnWidths: null, depth: 0 },
      },
      lastActiveRepo: "C:/code/alpha",
    }]);
  });

  it("keeps a repository cloned inside another at the left margin", () => {
    // Only a submodule belongs to its parent. An unrelated clone that happens
    // to sit inside one is its own project, so it is listed, not indented.
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo", "C:/repo/tools/other"]);

    expect(host.sent).toContainEqual(["main", {
      command: "loadRepos",
      repos: {
        "C:/repo": { columnWidths: null, depth: 0 },
        "C:/repo/tools/other": { columnWidths: null, depth: 0 },
      },
      lastActiveRepo: "C:/repo",
    }]);
  });

  it("indents found repositories that are submodules of an outer one", () => {
    // A folder walk finds the root and its checked-out submodules as separate
    // repositories; only the root's recursive scan knows how they nest.
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/suite" }));
    completeFindRepositories(host, core, ["C:/suite", "C:/suite/app", "C:/suite/app/vendor/lib"]);
    const scan = host.gitRequests.findIndex(
      (request) => request.args[0] === "submodule" && request.cwd === "C:/suite",
    );
    completeGitAt(host, core, scan, [
      " 7db87137f0bbec0c75a94ab93c7544764af84517 app (v1)",
      " 0200cd23a33886a189787b2845fc9834a0530587 app/vendor/lib (v2)",
    ].join("\n"));

    const loadRepos = host.sent
      .map(([, message]) => message as { command: string; repos?: Record<string, { depth?: number }> })
      .filter((message) => message.command === "loadRepos")
      .pop();
    expect(loadRepos?.repos?.["C:/suite"]?.depth).toBe(0);
    expect(loadRepos?.repos?.["C:/suite/app"]?.depth).toBe(1);
    expect(loadRepos?.repos?.["C:/suite/app/vendor/lib"]?.depth).toBe(2);
  });

  it("shows only the last opened folder's repositories", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/first" }));
    completeFindRepositories(host, core, ["C:/first"]);
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/second" }));
    completeFindRepositories(host, core, ["C:/second"]);

    const loadRepos = host.sent
      .map(([, message]) => message as { command: string; repos?: Record<string, unknown> })
      .filter((message) => message.command === "loadRepos")
      .pop();
    expect(Object.keys(loadRepos?.repos ?? {})).toEqual(["C:/second"]);
  });

  it("scans for submodules only in the repository it opens", () => {
    // `git submodule status --recursive` costs seconds per repository and the
    // git runner allows four at a time. Asking it of every row would leave a
    // folder of clones queueing scans ahead of the commit query the view is
    // waiting on, which reads as a window stuck on "Loading ...".
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    const found = Array.from({ length: 40 }, (_, index) => `C:/code/repo-${index}`);
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/code" }));
    completeFindRepositories(host, core, found);

    const scans = host.gitRequests.filter((request) => request.args[0] === "submodule");
    expect(scans.map((request) => request.cwd)).toEqual(["C:/code/repo-0"]);
  });

  it("returns to the chooser when the folder holds no repository", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/empty" }));
    completeFindRepositories(host, core, []);

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRepositoryRequired",
      recent: [],
      lastActive: "",
      error: "there is no git repository in C:/empty",
    }]);
  });

  it("reports the commits repo status once the view is ready", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: true, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneCommitsRepoStatus",
      exists: true,
      path: "C:/home/.commits/repo",
      message: "",
    }]);
  });

  it("reports the commits repo as absent when the host cannot resolve it", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue = { ok: false, exists: false, path: "", parentPath: "", error: "no home directory" };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneCommitsRepoStatus",
      exists: false,
      path: "",
      message: "",
    }]);
  });

  it("clones the commits repo into the reported path when it does not exist yet", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: false, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));

    expect(host.gitRequests).toHaveLength(1);
    expect(host.gitRequests[0].cwd).toBe("C:/home/.commits");
    expect(host.gitRequests[0].args).toEqual([
      "clone", "https://github.com/an-dr/commits.git", "C:/home/.commits/repo",
    ]);

    completeGitAt(host, core, 0, "");

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneCommitsRepoStatus",
      exists: true,
      path: "C:/home/.commits/repo",
      message: "Cloned to C:/home/.commits/repo",
    }]);
  });

  it("ignores a repeat clone request while one is already in flight", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: false, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));

    expect(host.gitRequests).toHaveLength(1);

    completeGitAt(host, core, 0, "");
    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));

    // Once the first clone has finished, a further click is the "already
    // cloned" no-op path, not a second clone.
    expect(host.gitRequests).toHaveLength(1);
  });

  it("no-ops the clone with a message when the repo already exists", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: true, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));

    expect(host.gitRequests).toHaveLength(0);
    expect(host.sent).toContainEqual(["main", {
      command: "standaloneCommitsRepoStatus",
      exists: true,
      path: "C:/home/.commits/repo",
      message: "Already cloned at C:/home/.commits/repo",
    }]);
  });

  it("reports a failed clone with git's own error", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: false, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneCloneCommitsRepo" }));

    failGitAt(host, core, 0, "fatal: unable to access the remote\n");

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneCommitsRepoStatus",
      exists: false,
      path: "C:/home/.commits/repo",
      message: "Clone failed: fatal: unable to access the remote",
    }]);
  });

  it("opens the commits repo once it exists", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: true, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenCommitsRepo" }));
    completeFindRepositories(host, core, ["C:/home/.commits/repo"]);

    expect(host.sent).toContainEqual(["main", {
      command: "loadRepos",
      repos: { "C:/home/.commits/repo": { columnWidths: null, depth: 0 } },
      lastActiveRepo: "C:/home/.commits/repo",
    }]);
  });

  it("does nothing when asked to open the commits repo before it is cloned", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: false, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenCommitsRepo" }));

    expect(host.sent.some(([, message]) => (message as { command?: string }).command === "loadRepos"))
      .toBe(false);
  });

  it("reveals the commits repo folder once it exists", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: true, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenCommitsRepoFolder" }));

    expect(host.osRequests).toContainEqual({
      requestId: 50_000, action: "reveal-directory", value: "C:/home/.commits/repo",
    });
  });

  it("does nothing when asked to reveal the commits repo folder before it is cloned", () => {
    const host = new StubHost();
    host.commitsRepoStatusValue =
      { ok: true, exists: false, path: "C:/home/.commits/repo", parentPath: "C:/home/.commits", error: "" };
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenCommitsRepoFolder" }));

    expect(host.osRequests).toHaveLength(0);
  });

  it("checks for an update at boot when a manifest URL is configured", () => {
    const host = new StubHost();
    host.settingsBytes = new TextEncoder().encode(JSON.stringify({
      version: 3,
      core: {},
      app: { mode: "dark", lightTheme: "paper", darkTheme: "graphite", updateManifestUrl: "https://example.com/manifest.json" },
    }));
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    expect(host.updateRequests).toEqual([
      { requestId: 70_000, action: "check" },
    ]);
  });

  it("leaves the source to the host's release default when no manifest URL is configured", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    expect(host.updateRequests).toEqual([{ requestId: 70_000, action: "check" }]);
  });

  it("announces an available update once the check finds a newer version", () => {
    const host = new StubHost();
    host.settingsBytes = new TextEncoder().encode(JSON.stringify({
      version: 3,
      core: {},
      app: { mode: "dark", lightTheme: "paper", darkTheme: "graphite", updateManifestUrl: "https://example.com/manifest.json" },
    }));
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receiveUpgradeResult({
      requestId: host.updateRequests[0].requestId,
      ok: true,
      available: true,
      fresh: false,
      version: "9.9.9",
      error: "",
    });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneUpdateStatus",
      available: true,
      version: "9.9.9",
      ready: false,
      message: "Update 9.9.9 available",
    }]);
  });

  it("stages the update on standaloneStartUpdate and reports readiness once staged", () => {
    const host = new StubHost();
    host.settingsBytes = new TextEncoder().encode(JSON.stringify({
      version: 3,
      core: {},
      app: { mode: "dark", lightTheme: "paper", darkTheme: "graphite", updateManifestUrl: "https://example.com/manifest.json" },
    }));
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receiveUpgradeResult({
      requestId: host.updateRequests[0].requestId,
      ok: true,
      available: true,
      fresh: false,
      version: "9.9.9",
      error: "",
    });

    core.receivePageJson(JSON.stringify({ command: "standaloneStartUpdate" }));

    expect(host.updateRequests).toHaveLength(2);
    expect(host.updateRequests[1]).toEqual({
      requestId: expect.any(Number), action: "stage",
    });

    core.receiveUpgradeResult({ requestId: host.updateRequests[1].requestId, ok: true, available: true, fresh: false, version: "9.9.9", error: "" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneUpdateStatus",
      available: true,
      version: "9.9.9",
      ready: true,
      message: "Update 9.9.9 ready — restart to apply",
    }]);
  });

  it("ignores standaloneStartUpdate when no update is available", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneStartUpdate" }));

    expect(host.updateRequests).toHaveLength(0);
  });

  it("reports install status and version at boot, independent of any manifest URL", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);

    bootPastUpdateCheck(core, host);

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "ready", registration: "none", version: "0.2.0", message: "",
    }]);
  });

  it("announces a just-applied update once at boot, regardless of installed state", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: true, registered: false, justUpdated: true, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);

    bootPastUpdateCheck(core, host);

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "hidden", registration: "unregistered", version: "0.2.0", message: "Updated to version 0.2.0",
    }]);
  });

  it("stages the running build on standaloneInstall and reports readiness once an existing launcher will apply it", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));

    expect(host.updateRequests.map(({ action }) => action)).toEqual(["install"]);
    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "ready", registration: "none", version: "0.2.0", message: "Installing…",
    }]);

    core.receiveUpgradeResult({ requestId: host.updateRequests[0].requestId, ok: true, available: true, fresh: false, version: "", error: "" });
    core.receiveDesktopResult({ requestId: host.updateRequests[0].requestId, ok: true, error: "" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus",
      status: "staged",
      registration: "none",
      version: "0.2.0",
      message: "Installed and registered — restart commits.exe to apply.",
    }]);
  });

  it("reports completion directly when nothing was installed and the files landed in place", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);
    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));

    core.receiveUpgradeResult({ requestId: host.updateRequests[0].requestId, ok: true, available: true, fresh: true, version: "", error: "" });
    core.receiveDesktopResult({ requestId: host.updateRequests[0].requestId, ok: true, error: "" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus",
      status: "done",
      registration: "none",
      version: "0.2.0",
      message: "Installed to ~/.commits/app and registered — launch commits.exe to use it.",
    }]);
  });

  it("keeps an install whose registration failed and says so", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);
    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));

    core.receiveUpgradeResult({ requestId: host.updateRequests[0].requestId, ok: true, available: true, fresh: true, version: "", error: "" });
    core.receiveDesktopResult({ requestId: host.updateRequests[0].requestId, ok: false, error: "denied" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus",
      status: "done",
      registration: "none",
      version: "0.2.0",
      message: "Installed to ~/.commits/app, but registration failed: denied — launch commits.exe to use it.",
    }]);
  });

  it("offers registration only in the installed run", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneRegister" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneUnregister" }));

    expect(host.updateRequests).toHaveLength(0);
  });

  it("registers an unregistered install and then offers to unregister it", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneUnregister" }));
    expect(host.updateRequests).toHaveLength(0);

    core.receivePageJson(JSON.stringify({ command: "standaloneRegister" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneRegister" }));
    expect(host.updateRequests.map(({ action }) => action)).toEqual(["register"]);

    core.receiveDesktopResult({ requestId: host.updateRequests[0].requestId, ok: true, error: "" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "hidden", registration: "registered", version: "0.2.0", message: "Registered with the system.",
    }]);
  });

  it("unregisters a registered install, keeping its files, and reports a failure without changing state", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: true, registered: true, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneUnregister" }));
    core.receiveDesktopResult({ requestId: host.updateRequests[0].requestId, ok: false, error: "access denied" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "hidden", registration: "registered", version: "0.2.0", message: "Unregister failed: access denied",
    }]);

    core.receivePageJson(JSON.stringify({ command: "standaloneUnregister" }));
    core.receiveDesktopResult({ requestId: host.updateRequests[1].requestId, ok: true, error: "" });

    expect(host.updateRequests.map((request) => request.action)).toEqual(["unregister", "unregister"]);
    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus",
      status: "hidden",
      registration: "unregistered",
      version: "0.2.0",
      message: "Unregistered from the system — files kept in ~/.commits/app.",
    }]);
  });

  it("ignores standaloneInstall once already installed", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);

    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));

    expect(host.updateRequests).toHaveLength(0);
  });

  it("reports a failed install without losing the not-installed state", () => {
    const host = new StubHost();
    host.installStatusValue = { ok: true, installed: false, registered: false, justUpdated: false, version: "0.2.0", error: "" };
    const core = new CommitsCore(host);
    bootPastUpdateCheck(core, host);
    core.receivePageJson(JSON.stringify({ command: "standaloneInstall" }));

    core.receiveUpgradeResult({ requestId: host.updateRequests[0].requestId, ok: false, available: false, fresh: false, version: "", error: "disk full" });

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneInstallStatus", status: "ready", registration: "none", version: "0.2.0", message: "Install failed: disk full",
    }]);
  });

  it("loads settings before repository messages and acknowledges atomic saves", () => {
    const host = new StubHost();
    host.settingsBytes = new TextEncoder().encode(JSON.stringify({
      version: 3,
      core: { "commits.uiDensity": "Compact" },
      app: { mode: "dark", lightTheme: "paper", darkTheme: "graphite" },
    }));
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "standaloneSettings",
      settings: expect.objectContaining({ app: expect.objectContaining({ mode: "dark" }) }),
    })]);

    core.receivePageJson(JSON.stringify({
      command: "standaloneSaveSettings",
      requestId: 7,
      settings: { version: 3, core: {}, app: { mode: "light" } },
    }));
    expect(new TextDecoder().decode(host.settingsBytes)).toContain('"mode": "light"');
    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "standaloneSettingsSaved", requestId: 7, error: "",
    })]);
  });

  it("keeps active settings when a save fails", () => {
    const host = new StubHost();
    host.settingsSaveError = "disk full";
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({
      command: "standaloneSaveSettings",
      requestId: 8,
      settings: { version: 3, core: {}, app: { mode: "dark" } },
    }));

    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "standaloneSettingsSaved",
      requestId: 8,
      settings: expect.objectContaining({ app: expect.objectContaining({ mode: "system" }) }),
      error: "disk full",
    })]);
  });

  it("asks Bones for a folder when no repository is available", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRepositoryRequired",
      recent: [],
      lastActive: "",
      error: "",
    }]);

    core.receivePageJson(JSON.stringify({ command: "standaloneChooseRepository" }));
    expect(host.osRequests).toEqual([{ requestId: 50_000, action: "pick-folder", value: undefined }]);
  });

  it("maps the shared view's commit query to bounded correlated native Git reads", () => {
    const host = new StubHost();
    host.paths = ["C:/repo"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({
      command: "loadCommits",
      repo: "C:/repo",
      branchName: "",
      maxCommits: 100,
      showRemoteBranches: true,
      hard: false,
    }));

    expect(host.gitRequests).toHaveLength(3);
    expect(host.gitRequests.every((request) => request.cwd === "C:/repo" && request.timeoutMs === 15_000)).toBe(true);
    completeGit(host, core, "log", "abc1234\u001f\u001fAda\u001fada@example.test\u001f1\u001fInitial\n");
    completeGit(host, core, "show-ref", "abc1234 refs/heads/main\nabc1234 HEAD\n");
    completeGit(host, core, "status", "");

    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "loadCommits",
      head: "abc1234",
      commits: [expect.objectContaining({ hash: "abc1234", message: "Initial" })],
    })]);
  });

  it("serves a repository query that arrives before standaloneReady", () => {
    // The shared view starts querying as soon as it mounts, which happens
    // before the standalone page reports readiness. A dropped query is never
    // retried, so the view would wait for a reply that never comes.
    const host = new StubHost();
    host.launchValue = { kind: "repository", paths: ["C:/repo"] };
    const core = new CommitsCore(host);
    core.start();

    core.receivePageJson(JSON.stringify({ command: "loadBranches", showRemoteBranches: true, hard: false }));

    expect(host.gitRequests.length).toBeGreaterThan(0);
  });

  it("loads commits in the order the shared view actually emits", () => {
    const host = new StubHost();
    host.savedState = new TextEncoder().encode(
      JSON.stringify({
        settings: {},
        state: { version: 1, lastActiveRepository: "C:/repo", selectedCommit: null, find: "", findIsCaseSensitive: false, findIsRegex: false },
      }),
    );
    const core = new CommitsCore(host);
    core.start();

    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    core.receivePageJson(JSON.stringify({ command: "loadCommits", repo: "C:/repo", branchName: "", maxCommits: 300, showRemoteBranches: true, hard: false }));
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    expect(host.gitRequests.some((request) => request.args[0] === "log")).toBe(true);
  });

  it("records opened repositories as recent, most recent first", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/one" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/two" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/one" }));

    const saved = JSON.parse(new TextDecoder().decode(host.savedState));
    expect(saved.state.recentRepositories).toEqual(["C:/one", "C:/two"]);
  });

  it("opens the repository named on the command line", () => {
    const host = new StubHost();
    host.launchValue = { kind: "repository", paths: ["C:/from-cli"] };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "loadRepos",
      repos: expect.objectContaining({ "C:/from-cli": expect.anything() }),
      lastActiveRepo: "C:/from-cli",
    })]);
  });

  it("leaves the remembered repository on the chooser rather than opening it", () => {
    // The whole point of asking for a path is that nothing reattaches on its
    // own. The remembered one is still offered -- as the first recent entry.
    const host = new StubHost();
    host.savedState = new TextEncoder().encode(JSON.stringify({
      settings: {},
      state: {
        version: 1,
        lastActiveRepository: "C:/last",
        recentRepositories: ["C:/last", "C:/older"],
        selectedCommit: null,
        find: "",
        findIsCaseSensitive: false,
        findIsRegex: false,
      },
    }));
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRepositoryRequired",
      recent: ["C:/last", "C:/older"],
      lastActive: "C:/last",
      error: "",
    }]);
    expect(host.sent.some(([, message]) => isLoadRepos(message))).toBe(false);
  });

  it("carries the reason a command-line path was refused to the chooser", () => {
    const host = new StubHost();
    host.launchValue = { kind: "rejected", reason: "there is nothing at C:/nope" };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRepositoryRequired",
      recent: [],
      lastActive: "",
      error: "there is nothing at C:/nope",
    }]);
    expect(host.logs).toContainEqual(["warn", "ignoring the repository given on the command line: there is nothing at C:/nope"]);
  });

  it("says why only once, since reopening the chooser is not about the argument", () => {
    const host = new StubHost();
    host.launchValue = { kind: "rejected", reason: "C:/file.txt is a file, not a repository folder" };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    const chooserMessages = host.sent
      .filter(([, message]) => isRepositoryRequired(message))
      .map(([, message]) => (message as { error: string }).error);
    expect(chooserMessages).toEqual(["C:/file.txt is a file, not a repository folder", ""]);
  });

  it("answers a branch load even with no repository open", () => {
    // The view allows one branch load in flight and drops later requests
    // until this one replies. Silence here wedges it on "Loading ..." for the
    // rest of the session, including after a repository is finally chosen.
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "loadBranches", showRemoteBranches: true, hard: false }));

    expect(host.sent).toContainEqual(["main", {
      command: "loadBranches",
      branches: [],
      head: null,
      hard: false,
      isRepo: false,
    }]);
  });

  it("answers a commit load even with no repository open", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "loadCommits", branchName: "", maxCommits: 300, showRemoteBranches: true, hard: false }));

    expect(host.sent).toContainEqual(["main", {
      command: "loadCommits",
      commits: [],
      head: null,
      moreCommitsAvailable: false,
      hard: false,
    }]);
  });

  it("loads the repository chosen after an empty start", () => {
    // The whole chooser path end to end: nothing open, the view asks and is
    // answered, then a repository arrives and actually loads.
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "loadBranches", showRemoteBranches: true, hard: false }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/picked" }));
    completeFindRepositories(host, core, ["C:/picked"]);
    core.receivePageJson(JSON.stringify({ command: "loadBranches", showRemoteBranches: true, hard: false }));

    expect(host.gitRequests.some((request) => request.cwd === "C:/picked")).toBe(true);
  });

  it("records a backslash command-line path the way every other path is written", () => {
    // A shell hands over C:\repo; everything else here uses C:/repo. Left
    // unnormalised the same repository takes two recent rows.
    const host = new StubHost();
    host.launchValue = { kind: "repository", paths: ["C:\\code\\thing"] };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRecentRepositories",
      recent: ["C:/code/thing"],
      lastActive: "C:/code/thing",
    }]);
  });

  it("publishes the recent list for the menu, outside the chooser message", () => {
    // The menu needs this list exactly when a repository is open, which is
    // when the chooser's own message is never sent.
    const host = new StubHost();
    host.launchValue = { kind: "repository", paths: ["C:/opened"] };
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRecentRepositories",
      recent: ["C:/opened"],
      lastActive: "C:/opened",
    }]);
  });

  it("republishes the recent list when another repository is opened", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/first" }));
    completeFindRepositories(host, core, ["C:/first"]);
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/second" }));
    completeFindRepositories(host, core, ["C:/second"]);

    const published = host.sent
      .filter(([, message]) => isRecentRepositories(message))
      .map(([, message]) => (message as { recent: readonly string[] }).recent);
    expect(published[published.length - 1]).toEqual(["C:/second", "C:/first"]);
  });

  it("offers recent repositories when none can be opened", () => {
    const host = new StubHost();
    host.savedState = new TextEncoder().encode(JSON.stringify({
      settings: {},
      state: {
        version: 1,
        lastActiveRepository: null,
        recentRepositories: ["C:/one", "C:/two"],
        selectedCommit: null,
        find: "",
        findIsCaseSensitive: false,
        findIsRegex: false,
      },
    }));
    const core = new CommitsCore(host);

    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));

    expect(host.sent).toContainEqual(["main", {
      command: "standaloneRepositoryRequired",
      recent: ["C:/one", "C:/two"],
      lastActive: "",
      error: "",
    }]);
  });

  it("answers commitDetails with metadata and changed files", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "commitDetails", repo: "C:/repo", commitHash: "abc1234" }));

    completeGit(host, core, "show",
      ["abc1234", "par1 par2", "Ada", "ada@example.com", "1700000000", "Grace", "Subject line", "", "Body text"]
        .join("\u001f").replace("\u001fBody text", "\nBody text"));
    completeGitAt(host, core, 1, "M\tsrc/a.ts\nR100\told.ts\tnew.ts\nA\tadded.ts");
    // Git prints a rename's counts against the arrow form, which has to reduce
    // to the new path or the rename would show no counts at all.
    completeGitAt(host, core, 2, "3\t1\tsrc/a.ts\n5\t0\t{old.ts => new.ts}\n2\t0\tadded.ts");

    const reply = host.sent.map(([, message]) => message as { command: string; commitDetails?: unknown })
      .find((message) => message.command === "commitDetails");
    expect(reply?.commitDetails).toMatchObject({
      hash: "abc1234",
      parents: ["par1", "par2"],
      author: "Ada",
      email: "ada@example.com",
      date: 1_700_000_000,
      committer: "Grace",
      fileChanges: [
        { oldFilePath: "src/a.ts", newFilePath: "src/a.ts", type: "M", additions: 3, deletions: 1 },
        { oldFilePath: "old.ts", newFilePath: "new.ts", type: "R", additions: 5, deletions: 0 },
        { oldFilePath: "added.ts", newFilePath: "added.ts", type: "A", additions: 2, deletions: 0 },
      ],
    });
  });

  it("reports commitDetails as null when the commit cannot be read", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "commitDetails", repo: "C:/repo", commitHash: "nothex!" }));

    const reply = host.sent.map(([, message]) => message as { command: string; commitDetails?: unknown })
      .find((message) => message.command === "commitDetails");
    expect(reply?.commitDetails).toBeNull();
  });

  it("runs a working-tree action and answers its outcome", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "stageFiles", repo: "C:/repo", files: ["src/a.ts"],
    }));

    expect(host.gitRequests[0].args).toEqual(["add", "--", "src/a.ts"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "stageFiles", status: null }]);
  });

  it("commits the staged changes with the message it was given", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitChanges", repo: "C:/repo", message: "  fix: the thing  ", amend: true,
    }));

    // No editor can open: the message is an argument and it is trimmed here.
    expect(host.gitRequests[0].args).toEqual([
      "commit", "--amend", "--message", "fix: the thing",
    ]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "commitChanges", status: null }]);
  });

  it("refuses to commit without a message rather than opening an editor", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitChanges", repo: "C:/repo", message: "", amend: false,
    }));

    expect(host.gitRequests).toHaveLength(0);
    expect(host.sent).toContainEqual([
      "main", { command: "commitChanges", status: "A commit needs a message." },
    ]);
  });

  it("ignores a command it does not recognise instead of answering it", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "notARealCommand", repo: "C:/repo" }));

    expect(host.logs).toContainEqual([
      "debug",
      "ignored unsupported view command: notARealCommand",
    ]);
  });

  it("checks out a branch", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "checkoutBranch", repo: "C:/repo", branchName: "feature", remoteBranch: null,
    }));
    expect(host.gitRequests[0].args).toEqual(["checkout", "feature"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "checkoutBranch", status: null }]);
  });

  it("checks out a remote branch as a new local branch", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "checkoutBranch", repo: "C:/repo", branchName: "feature", remoteBranch: "origin/feature",
    }));
    expect(host.gitRequests[0].args).toEqual(["checkout", "-b", "feature", "origin/feature"]);
  });

  it("renames a branch", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "renameBranch", repo: "C:/repo", oldName: "old", newName: "new",
    }));
    expect(host.gitRequests[0].args).toEqual(["branch", "-m", "old", "new"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "renameBranch", status: null }]);
  });

  it("deletes a branch, forcing when asked", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "deleteBranch", repo: "C:/repo", branchName: "old", forceDelete: true,
    }));
    expect(host.gitRequests[0].args).toEqual(["branch", "-D", "old"]);
    failGitAt(host, core, 0, "error: the branch 'old' is not fully merged");
    expect(host.sent).toContainEqual([
      "main", { command: "deleteBranch", status: "error: the branch 'old' is not fully merged" },
    ]);
  });

  it("merges a branch, forcing a merge commit when asked", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "mergeBranch", repo: "C:/repo", branchName: "feature", createNewCommit: true,
    }));
    expect(host.gitRequests[0].args).toEqual(["merge", "feature", "--no-ff"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "mergeBranch", status: null }]);
  });

  it("deletes a tag", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "deleteTag", repo: "C:/repo", tagName: "v1.0.0" }));
    expect(host.gitRequests[0].args).toEqual(["tag", "-d", "v1.0.0"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "deleteTag", status: null }]);
  });

  it("pushes a tag to the chosen remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "pushTag", repo: "C:/repo", tagName: "v1.0.0", remote: "upstream" }));
    expect(host.gitRequests[0].args).toEqual(["push", "upstream", "v1.0.0"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "pushTag", status: null }]);
  });

  it("pushes a branch to the chosen remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "pushBranch", repo: "C:/repo", branchName: "feature", remote: "origin", force: false,
    }));
    expect(host.gitRequests[0].args).toEqual(["push", "origin", "feature"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "pushBranch", status: null }]);
  });

  it("force pushes a branch with a lease only when the request forces it", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "pushBranch", repo: "C:/repo", branchName: "feature", remote: "origin", force: true,
    }));
    expect(host.gitRequests[0].args).toEqual(["push", "--force-with-lease", "origin", "feature"]);
  });

  it("adds a remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "addRemote", repo: "C:/repo", name: "upstream", url: "https://github.com/an-dr/commits.git",
    }));
    expect(host.gitRequests[0].args).toEqual(["remote", "add", "upstream", "https://github.com/an-dr/commits.git"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "addRemote", status: null }]);
  });

  it("renames a remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "renameRemote", repo: "C:/repo", oldName: "origin", newName: "upstream",
    }));
    expect(host.gitRequests[0].args).toEqual(["remote", "rename", "origin", "upstream"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "renameRemote", status: null }]);
  });

  it("removes a remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "removeRemote", repo: "C:/repo", name: "upstream" }));
    expect(host.gitRequests[0].args).toEqual(["remote", "remove", "upstream"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "removeRemote", status: null }]);
  });

  it("changes a remote's URL", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "setRemoteUrl", repo: "C:/repo", name: "origin", url: "https://github.com/an-dr/commits2.git",
    }));
    expect(host.gitRequests[0].args).toEqual(["remote", "set-url", "origin", "https://github.com/an-dr/commits2.git"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "setRemoteUrl", status: null }]);
  });

  it("sets the default push remote in local config", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "setDefaultRemote", repo: "C:/repo", name: "upstream" }));
    expect(host.gitRequests[0].args).toEqual(["config", "remote.pushDefault", "upstream"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "setDefaultRemote", status: null }]);
  });

  it("pulls one remote branch into the current branch", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "pullBranch", repo: "C:/repo", remote: "origin", branchName: "feature",
    }));
    expect(host.gitRequests[0].args).toEqual(["pull", "origin", "feature"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "pullBranch", status: null }]);
  });

  it("deletes a branch on its remote", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "deleteRemoteBranch", repo: "C:/repo", remote: "origin", branchName: "old",
    }));
    expect(host.gitRequests[0].args).toEqual(["push", "origin", "--delete", "old"]);
    failGitAt(host, core, 0, "error: unable to delete 'old': remote ref does not exist");
    expect(host.sent).toContainEqual([
      "main",
      { command: "deleteRemoteBranch", status: "error: unable to delete 'old': remote ref does not exist" },
    ]);
  });

  it("pushes the current repo and reports success", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "remoteOperation", operation: "push" }));

    expect(host.gitRequests[0].cwd).toBe("C:/repo");
    expect(host.gitRequests[0].args).toEqual(["push"]);
    completeGitAt(host, core, 0, "");
    expect(host.sent).toContainEqual(["main", { command: "remoteOperation", operation: "push", status: null }]);
  });

  it("fetches every remote and reports Git's own failure text", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "remoteOperation", operation: "fetch" }));

    expect(host.gitRequests[0].args).toEqual(["fetch", "--all"]);
    failGitAt(host, core, 0, "fatal: could not read Username for 'https://example.com': terminal prompts disabled");
    expect(host.sent).toContainEqual([
      "main",
      {
        command: "remoteOperation",
        operation: "fetch",
        status: "fatal: could not read Username for 'https://example.com': terminal prompts disabled",
      },
    ]);
  });

  it("pulls the current repo without a repository open", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "remoteOperation", operation: "pull" }));

    expect(host.gitRequests).toHaveLength(0);
    expect(host.sent).toContainEqual([
      "main", { command: "remoteOperation", operation: "pull", status: "No repository is open." },
    ]);
  });

  it("reports the working tree as staged and unstaged entries", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "workingTreeChanges", repo: "C:/repo" }));

    expect(host.gitRequests[0].args).toEqual([
      "status", "--porcelain=v2", "-z", "--untracked-files=all",
    ]);
    expect(host.gitRequests[1].args).toContain("--cached");
    // A file modified in both places, one staged only, one untracked, and a
    // rename, which names its old path in a field of its own.
    completeGitAt(host, core, 0, [
      "1 MM N... 100644 100644 100644 aaa bbb both.ts",
      "1 M. N... 100644 100644 100644 aaa bbb staged.ts",
      "2 R. N... 100644 100644 100644 aaa bbb R100 new.ts",
      "old.ts",
      "? fresh.ts",
      "",
    ].join("\0"));
    completeGitAt(host, core, 1, "3\t1\tboth.ts\x002\t0\tstaged.ts\x005\t0\t\x00old.ts\x00new.ts\x00");
    completeGitAt(host, core, 2, "1\t1\tboth.ts\x007\t0\tfresh.ts\x00");

    const reply = host.sent
      .map(([, message]) => message as { command: string; changes?: unknown[]; error?: string | null })
      .find((message) => message.command === "workingTreeChanges");
    expect(reply?.error).toBeNull();
    expect(reply?.changes).toEqual([
      { path: "both.ts", oldPath: undefined, status: "M", staged: true, additions: 3, deletions: 1, submodule: null },
      { path: "both.ts", status: "M", staged: false, additions: 1, deletions: 1, submodule: null },
      { path: "staged.ts", oldPath: undefined, status: "M", staged: true, additions: 2, deletions: 0, submodule: null },
      { path: "new.ts", oldPath: "old.ts", status: "R", staged: true, additions: 5, deletions: 0, submodule: null },
      { path: "fresh.ts", status: "U", staged: false, additions: 7, deletions: 0, submodule: null },
    ]);
  });

  it("reports why the working tree could not be read", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({ command: "workingTreeChanges", repo: "C:/repo" }));
    failGitAt(host, core, 0, "fatal: not a git repository");
    completeGitAt(host, core, 1, "");
    completeGitAt(host, core, 2, "");

    const reply = host.sent
      .map(([, message]) => message as { command: string; error?: string | null })
      .find((message) => message.command === "workingTreeChanges");
    expect(reply?.error).toBe("fatal: not a git repository");
  });

  it("lists unmerged porcelain-v2 files in working-tree changes", () => {
    const host = new StubHost(); const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    core.receivePageJson(JSON.stringify({ command: "workingTreeChanges", repo: "C:/repo" }));
    completeGitAt(host, core, 0, "u UU N... 100644 100644 100644 100644 aaa bbb ccc conflict file.ts\0");
    completeGitAt(host, core, 1, "");
    completeGitAt(host, core, 2, "1\t1\tconflict file.ts\0");
    const reply = host.sent.map(([, value]) => value as { command: string; changes?: unknown[] }).find((message) => message.command === "workingTreeChanges");
    expect(reply?.changes).toEqual([{ path: "conflict file.ts", status: "C", staged: false, additions: 1, deletions: 1, submodule: null }]);
  });

  it("reports what each branch tracks and where each remote points", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "loadBranches", showRemoteBranches: true, hard: false,
    }));

    completeGitAt(host, core, 0, "refs/heads/main\nrefs/remotes/origin/main\n");
    completeGitAt(host, core, 1, "main\n");
    completeGitAt(host, core, 2, "main\u001forigin/main\nwork\u001f\n");
    completeGitAt(host, core, 3,
      "origin\thttps://github.com/an-dr/commits (fetch)\norigin\tssh://git@github.com/an-dr/commits (push)\n");
    completeGitAt(host, core, 4, "origin\n");
    completeGitAt(host, core, 5, "v1.0.0\nv1.1.0\n");
    completeGitAt(host, core, 6, "abc123\trefs/tags/v1.0.0\n");
    completeGitAt(host, core, 7, "2\t1\n");

    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "loadBranches",
      upstreams: { main: "origin/main" },
      remotes: { origin: "https://github.com/an-dr/commits" },
      defaultRemote: "origin",
      tags: ["v1.0.0", "v1.1.0"],
      remoteTags: { "v1.0.0": "origin" },
      aheadBehind: { ahead: 2, behind: 1 },
    })]);
  });

  it("reports no tags rather than failing when the repository has none", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "loadBranches", showRemoteBranches: false, hard: false,
    }));

    completeGitAt(host, core, 0, "refs/heads/main\n");
    completeGitAt(host, core, 1, "main\n");
    completeGitAt(host, core, 2, "main\u001f\n");
    completeGitAt(host, core, 3, "");
    completeGitAt(host, core, 4, "", 1);
    completeGitAt(host, core, 5, "");
    completeGitAt(host, core, 6, "", 1);
    completeGitAt(host, core, 7, "", 1);

    expect(host.sent).toContainEqual(["main", expect.objectContaining({
      command: "loadBranches",
      tags: [],
      defaultRemote: null,
    })]);
  });

  it("answers commitComparison with the files that differ", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitComparison", repo: "C:/repo", fromHash: "aaa1111", toHash: "bbb2222",
    }));

    expect(host.gitRequests[0].args).toEqual([
      "diff", "--no-color", "--no-ext-diff", "-M", "-r", "--name-status", "aaa1111", "bbb2222",
    ]);
    expect(host.gitRequests[1].args).toContain("--numstat");
    completeGitAt(host, core, 0, "M\tsrc/a.ts\nR100\told.ts\tnew.ts\n");
    completeGitAt(host, core, 1, "3\t1\tsrc/a.ts\n5\t0\told.ts => new.ts\n");

    expect(host.sent).toContainEqual(["main", {
      command: "commitComparison",
      error: null,
      fileChanges: [
        { oldFilePath: "src/a.ts", newFilePath: "src/a.ts", type: "M", additions: 3, deletions: 1 },
        { oldFilePath: "old.ts", newFilePath: "new.ts", type: "R", additions: 5, deletions: 0 },
      ],
    }]);
  });

  it("reports a comparison the host cannot make instead of staying silent", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitComparison", repo: "C:/repo", fromHash: "*", toHash: "bbb2222",
    }));

    expect(host.gitRequests).toHaveLength(0);
    const reply = host.sent
      .map(([, message]) => message as { command: string; error?: string | null })
      .find((message) => message.command === "commitComparison");
    expect(reply?.error).toContain("cannot be compared");
  });

  it("carries Git's own reason when a comparison fails", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitComparison", repo: "C:/repo", fromHash: "aaa1111", toHash: "bbb2222",
    }));
    failGitAt(host, core, 0, "fatal: bad object bbb2222");
    completeGitAt(host, core, 1, "");

    const reply = host.sent
      .map(([, message]) => message as { command: string; error?: string | null })
      .find((message) => message.command === "commitComparison");
    expect(reply?.error).toBe("fatal: bad object bbb2222");
  });

  it("answers only the newest comparison", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "commitComparison", repo: "C:/repo", fromHash: "aaa1111", toHash: "bbb2222",
    }));
    core.receivePageJson(JSON.stringify({
      command: "commitComparison", repo: "C:/repo", fromHash: "ccc3333", toHash: "ddd4444",
    }));
    for (const index of [2, 3]) completeGitAt(host, core, index, "M\tsecond.ts\n");
    for (const index of [0, 1]) completeGitAt(host, core, index, "M\tfirst.ts\n");

    const replies = host.sent
      .map(([, message]) => message as { command: string; fileChanges?: Array<{ newFilePath: string }> })
      .filter((message) => message.command === "commitComparison");
    expect(replies).toHaveLength(1);
    expect(replies[0].fileChanges?.[0].newFilePath).toBe("second.ts");
  });

  it("answers fullDiffContent with the file diff and both endpoints", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest()));

    expect(host.gitRequests[0].args).toEqual(["rev-list", "--parents", "-n", "1", "abc1234"]);
    completeGitAt(host, core, 0, "abc1234 par1 par2\n");

    expect(host.gitRequests[1].args).toEqual([
      "diff", "--no-color", "--no-ext-diff", "-M", "par1", "abc1234", "--", "src/a.ts",
    ]);
    expect(host.gitRequests[2].args).toEqual(["show", "par1:src/a.ts"]);
    expect(host.gitRequests[3].args).toEqual(["show", "abc1234:src/a.ts"]);
    completeGitAt(host, core, 1, "@@ -1 +1 @@\n-old\n+new\n");
    completeGitAt(host, core, 2, "old\n");
    completeGitAt(host, core, 3, "new\n");

    expect(fullDiffReply(host)).toEqual({
      command: "fullDiffContent",
      diff: "@@ -1 +1 @@\n-old\n+new\n",
      oldContent: "old\n",
      newContent: "new\n",
      oldExists: true,
      newExists: true,
    });
  });

  it("diffs a root commit against the empty tree", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest()));
    completeGitAt(host, core, 0, "abc1234\n");

    expect(host.gitRequests[1].args).toContain("4b825dc642cb6eb9a060e54bf8d69288fbee4904");
    completeGitAt(host, core, 1, "@@ -0,0 +1 @@\n+new\n");
    completeGitAt(host, core, 2, "", 128);
    completeGitAt(host, core, 3, "new\n");

    expect(fullDiffReply(host)).toMatchObject({ oldExists: false, oldContent: null, newExists: true });
  });

  it("reads only the surviving endpoint of an added file", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({ type: "A" })));
    completeGitAt(host, core, 0, "abc1234 par1\n");

    expect(host.gitRequests).toHaveLength(3);
    expect(host.gitRequests[2].args).toEqual(["show", "abc1234:src/a.ts"]);
    completeGitAt(host, core, 1, "@@ -0,0 +1 @@\n+new\n");
    completeGitAt(host, core, 2, "new\n");

    expect(fullDiffReply(host)).toMatchObject({ oldExists: false, newExists: true });
  });

  it("reads only the surviving endpoint of a deleted file", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({ type: "D" })));
    completeGitAt(host, core, 0, "abc1234 par1\n");

    expect(host.gitRequests).toHaveLength(3);
    expect(host.gitRequests[2].args).toEqual(["show", "par1:src/a.ts"]);
    completeGitAt(host, core, 1, "@@ -1 +0,0 @@\n-old\n");
    completeGitAt(host, core, 2, "old\n");

    expect(fullDiffReply(host)).toMatchObject({ oldExists: true, newExists: false, newContent: null });
  });

  it("treats a binary endpoint as absent instead of decoding it", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({ newFilePath: "icon.png", oldFilePath: "icon.png" })));
    completeGitAt(host, core, 0, "abc1234 par1\n");
    completeGitAt(host, core, 1, "Binary files a/icon.png and b/icon.png differ\n");
    completeGitAt(host, core, 2, "\u0000\u0001PNG");
    completeGitAt(host, core, 3, "\u0000\u0002PNG");

    expect(fullDiffReply(host)).toMatchObject({
      oldExists: false,
      oldContent: null,
      newExists: false,
      newContent: null,
    });
  });

  it("answers only the newest file read", () => {
    // The reply names no file, so a slower earlier read would otherwise land
    // under the filename of the file clicked after it.
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({ newFilePath: "first.ts", oldFilePath: "first.ts" })));
    core.receivePageJson(JSON.stringify(fullDiffRequest({ newFilePath: "second.ts", oldFilePath: "second.ts" })));
    // The newest read finishes first; the older one lands afterwards.
    completeGitAt(host, core, 1, "abc1234 par1\n");
    for (const index of [2, 3, 4]) completeGitAt(host, core, index, "second\n");
    completeGitAt(host, core, 0, "abc1234 par1\n");
    for (const index of [5, 6, 7]) completeGitAt(host, core, index, "first\n");

    const replies = host.sent
      .map(([, message]) => message as { command: string; newContent?: string | null })
      .filter((message) => message.command === "fullDiffContent");
    expect(replies).toEqual([expect.objectContaining({ newContent: "second\n" })]);
  });

  it("names both paths of a renamed file across a comparison", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({
      fromHash: "aaa1111",
      toHash: "bbb2222",
      oldFilePath: "old.ts",
      newFilePath: "new.ts",
      type: "R",
    })));

    // A comparison names its own old side, so no parent has to be resolved.
    expect(host.gitRequests[0].args).toEqual([
      "diff", "--no-color", "--no-ext-diff", "-M", "aaa1111", "bbb2222", "--", "old.ts", "new.ts",
    ]);
    expect(host.gitRequests[1].args).toEqual(["show", "aaa1111:old.ts"]);
    expect(host.gitRequests[2].args).toEqual(["show", "bbb2222:new.ts"]);
  });

  it("reports a file as unreadable when its diff fails", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest()));
    completeGitAt(host, core, 0, "abc1234 par1\n");
    completeGitAt(host, core, 1, "", 128);
    completeGitAt(host, core, 2, "old\n");
    completeGitAt(host, core, 3, "new\n");

    expect(fullDiffReply(host)).toMatchObject({ diff: null });
  });

  it("diffs an unstaged file against the index and the working tree", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({
      fromHash: "*", toHash: "*", staged: false,
    })));

    expect(host.gitRequests[0].args).toEqual([
      "diff", "--no-color", "--no-ext-diff", "-M", "--", "src/a.ts",
    ]);
    expect(host.gitRequests[1].args).toEqual(["show", ":src/a.ts"]);
    completeGitAt(host, core, 0, "@@ -1 +1 @@\n-indexed\n+on disk\n");
    completeGitAt(host, core, 1, "indexed\n");

    // Only the working tree needs the host: Git cannot print a file on disk.
    expect(host.osRequests).toEqual([
      { requestId: 50_000, action: "read-file", value: "C:/repo\nsrc/a.ts" },
    ]);
    core.receiveOsResult({ requestId: 50_000, accepted: true, value: "on disk\n", error: "" });

    expect(fullDiffReply(host)).toEqual({
      command: "fullDiffContent",
      diff: "@@ -1 +1 @@\n-indexed\n+on disk\n",
      oldContent: "indexed\n",
      newContent: "on disk\n",
      oldExists: true,
      newExists: true,
    });
  });

  it("diffs a staged file between HEAD and the index without leaving Git", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({
      fromHash: "*", toHash: "*", staged: true,
    })));

    expect(host.gitRequests[0].args).toContain("--cached");
    expect(host.gitRequests[1].args).toEqual(["show", "HEAD:src/a.ts"]);
    expect(host.gitRequests[2].args).toEqual(["show", ":src/a.ts"]);
    completeGitAt(host, core, 0, "@@ -1 +1 @@\n-committed\n+staged\n");
    completeGitAt(host, core, 1, "committed\n");
    completeGitAt(host, core, 2, "staged\n");

    expect(host.osRequests).toEqual([]);
    expect(fullDiffReply(host)).toMatchObject({
      oldContent: "committed\n",
      newContent: "staged\n",
    });
  });

  it("reports no working-tree side when the file cannot be read", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({ fromHash: "*", toHash: "*" })));
    completeGitAt(host, core, 0, "@@ -1 +0,0 @@\n-gone\n");
    completeGitAt(host, core, 1, "gone\n");
    core.receiveOsResult({ requestId: 50_000, accepted: false, value: "", error: "" });

    expect(fullDiffReply(host)).toMatchObject({ newExists: false, newContent: null });
  });

  it("answers a non-diffable revision without asking Git", () => {
    // The panel waits for this reply, so a revision that is neither a commit
    // nor the working tree still has to be answered rather than dropped.
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify(fullDiffRequest({
      fromHash: "refs/heads/main", toHash: "refs/heads/main",
    })));

    expect(host.gitRequests).toHaveLength(0);
    expect(fullDiffReply(host)).toMatchObject({ diff: null, oldExists: false, newExists: false });
  });

  it("logs across every selected branch", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "loadCommits",
      repo: "C:/repo",
      branchName: "main",
      branches: ["main", "dev"],
      maxCommits: 300,
      showRemoteBranches: true,
      hard: false,
    }));

    const log = host.gitRequests.find((request) => request.args[0] === "log");
    expect(log?.args).toEqual(expect.arrayContaining(["main", "dev"]));
    expect(log?.args).not.toContain("--branches");
  });

  it("logs across every ref when nothing is selected", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "loadCommits",
      repo: "C:/repo",
      branchName: "",
      branches: [""],
      maxCommits: 300,
      showRemoteBranches: true,
      hard: false,
    }));

    const log = host.gitRequests.find((request) => request.args[0] === "log");
    expect(log?.args).toContain("--branches");
  });

  it("points the view at a newly opened repository", () => {
    const host = new StubHost();
    host.paths = ["C:/first"];
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/second" }));
    completeFindRepositories(host, core, ["C:/second"]);

    const loadRepos = host.sent
      .map(([, message]) => message as { command: string; lastActiveRepo?: string | null })
      .filter((message) => message.command === "loadRepos")
      .pop();
    expect(loadRepos?.lastActiveRepo).toBe("C:/second");
  });

  it("requests a Gravatar fetch-url and delivers the image as a data URI", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({
      command: "fetchAvatar", repo: "C:/repo", email: "MyEmailAddress@example.com", commits: ["abc1234"],
    }));

    expect(host.osRequests).toEqual([{
      requestId: 50_000,
      action: "fetch-url",
      value: "https://www.gravatar.com/avatar/0bc83cb571cd1c50ba6f3e8a78ef1346?s=80&d=404",
    }]);

    core.receiveOsResult({ requestId: 50_000, accepted: true, value: "image/jpeg;base64,/9j/", error: "" });

    expect(host.sent).toContainEqual(["main", {
      command: "fetchAvatar",
      email: "MyEmailAddress@example.com",
      image: "data:image/jpeg;base64,/9j/",
    }]);
  });

  it("sends nothing for a fetchAvatar request with no Gravatar for that address", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({
      command: "fetchAvatar", repo: "C:/repo", email: "nobody@example.com", commits: [],
    }));
    core.receiveOsResult({ requestId: 50_000, accepted: false, value: "", error: "" });

    expect(host.sent.some(([, message]) => (message as { command?: string }).command === "fetchAvatar"))
      .toBe(false);
  });

  it("signs in to GitHub via device flow and answers the waiting prompt", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "githubSignIn", id: "askpass-1" }));
    expect(host.osRequests).toEqual([
      { requestId: 50_000, action: "start-github-device-code", value: undefined },
    ]);

    core.receiveOsResult({
      requestId: 50_000, accepted: true,
      value: "ABCD-1234\nhttps://github.com/login/device\ndevice-code\n5\n900",
      error: "",
    });
    expect(host.sent).toContainEqual(["main", {
      command: "githubSignIn", promptId: "askpass-1", signInStatus: "code",
      userCode: "ABCD-1234", verificationUri: "https://github.com/login/device",
    }]);
    expect(host.osRequests.at(-1)).toEqual({
      requestId: 50_001, action: "poll-github-token", value: "device-code\n5\n900",
    });

    core.receiveOsResult({ requestId: 50_001, accepted: true, value: "gho_abc123", error: "" });
    expect(host.osRequests.at(-1)).toEqual({
      requestId: 50_002, action: "store-github-token", value: "gho_abc123",
    });
    expect(host.promptReplies).toContainEqual("askpass-1:x-access-token");
    expect(host.sent).toContainEqual(["main", { command: "githubSignIn", promptId: "askpass-1", signInStatus: "done" }]);
  });

  it("reports a GitHub sign-in that fails to start", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "githubSignIn", id: "askpass-1" }));
    core.receiveOsResult({
      requestId: 50_000, accepted: false, value: "",
      error: "GitHub sign-in is not configured for this build.",
    });

    expect(host.sent).toContainEqual(["main", {
      command: "githubSignIn", promptId: "askpass-1", signInStatus: "error",
      message: "GitHub sign-in is not configured for this build.",
    }]);
  });

  it("reports a GitHub sign-in that expires before it is approved", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "githubSignIn", id: "askpass-1" }));
    core.receiveOsResult({
      requestId: 50_000, accepted: true,
      value: "ABCD-1234\nhttps://github.com/login/device\ndevice-code\n5\n900",
      error: "",
    });
    core.receiveOsResult({
      requestId: 50_001, accepted: false, value: "",
      error: "The sign-in code expired before it was approved.",
    });

    expect(host.promptReplies).toEqual([]);
    expect(host.sent).toContainEqual(["main", {
      command: "githubSignIn", promptId: "askpass-1", signInStatus: "error",
      message: "The sign-in code expired before it was approved.",
    }]);
  });

  it("creates a branch at a commit, checking it out only when asked", () => {
    const run = (checkout: boolean): string[] | undefined => {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
      core.receivePageJson(JSON.stringify({
        command: "createBranch", repo: "C:/repo", branchName: "feature", commitHash: "abc", checkout,
      }));
      return host.gitRequests.at(-1)?.args;
    };

    expect(run(false)).toEqual(["branch", "feature", "abc"]);
    expect(run(true)).toEqual(["checkout", "-b", "feature", "abc"]);
  });

  it("repoints an existing branch only when the request forces it", () => {
    const run = (force: boolean): string[] | undefined => {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
      core.receivePageJson(JSON.stringify({
        command: "createBranch", repo: "C:/repo", branchName: "feature", commitHash: "abc",
        checkout: false, force,
      }));
      return host.gitRequests.at(-1)?.args;
    };

    expect(run(true)).toEqual(["branch", "-f", "feature", "abc"]);
    expect(run(false)).toEqual(["branch", "feature", "abc"]);
  });

  it("rebases the current branch onto a commit, dating the replay only when asked", () => {
    const run = (ignoreDate: boolean): string[] | undefined => {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
      core.receivePageJson(JSON.stringify({
        command: "rebase", repo: "C:/repo", commitHash: "abc1234", ignoreDate,
      }));
      return host.gitRequests.at(-1)?.args;
    };

    expect(run(false)).toEqual(["rebase", "abc1234"]);
    expect(run(true)).toEqual(["rebase", "abc1234", "--ignore-date"]);
  });

  it("continues or aborts using the in-flight operation's own command", () => {
    const cases: Array<[string, string, string[]]> = [
      ["rebase", "continue", ["rebase", "--continue"]],
      ["merge", "abort", ["merge", "--abort"]],
      ["cherry-pick", "continue", ["cherry-pick", "--continue"]],
      ["revert", "abort", ["revert", "--abort"]],
    ];

    for (const [operationType, action, args] of cases) {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

      core.receivePageJson(JSON.stringify({
        command: "inProgressAction", repo: "C:/repo", operationType, action,
      }));

      expect(host.gitRequests.at(-1)?.args, operationType).toEqual(args);
    }
  });

  it("runs each commit-targeted mutation against native git", () => {
    const cases: Array<[Record<string, unknown>, string[]]> = [
      [{ command: "checkoutCommit", commitHash: "abc" }, ["checkout", "abc"]],
      [{ command: "cherrypickCommit", commitHash: "abc", parentIndex: 0 }, ["cherry-pick", "abc"]],
      [{ command: "revertCommit", commitHash: "abc", parentIndex: 0 }, ["revert", "--no-edit", "abc"]],
      [{ command: "resetToCommit", commitHash: "abc", resetMode: "hard" }, ["reset", "--hard", "abc"]],
      [{ command: "mergeCommit", commitHash: "abc", createNewCommit: false }, ["merge", "abc"]],
    ];

    for (const [message, args] of cases) {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

      core.receivePageJson(JSON.stringify({ ...message, repo: "C:/repo" }));

      expect(host.gitRequests.at(-1)?.args, String(message.command)).toEqual(args);
    }
  });

  it("names the mainline only when a merge is being replayed", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "cherrypickCommit", repo: "C:/repo", commitHash: "abc", parentIndex: 2,
    }));

    expect(host.gitRequests.at(-1)?.args).toEqual(["cherry-pick", "-m", "2", "abc"]);
  });

  it("merges without fast-forward when a merge commit was asked for", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "mergeCommit", repo: "C:/repo", commitHash: "abc", createNewCommit: true,
    }));

    expect(host.gitRequests.at(-1)?.args).toEqual(["merge", "abc", "--no-ff"]);
  });

  it("never reads a malformed reset mode as the one that discards work", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "resetToCommit", repo: "C:/repo", commitHash: "abc", resetMode: "obliterate",
    }));

    expect(host.gitRequests.at(-1)?.args).toEqual(["reset", "--mixed", "abc"]);
  });

  it("creates an annotated tag with its message", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "addTag",
      repo: "C:/repo",
      tagName: "v1.2.0",
      commitHash: "abc1234",
      lightweight: false,
      message: "release",
    }));

    expect(host.gitRequests.at(-1)?.args).toEqual([
      "tag", "-a", "v1.2.0", "abc1234", "-m", "release",
    ]);
  });

  it("creates a lightweight tag without a message Git would reject", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "addTag",
      repo: "C:/repo",
      tagName: "v1.2.0",
      commitHash: "abc1234",
      lightweight: true,
      message: "",
    }));

    expect(host.gitRequests.at(-1)?.args).toEqual(["tag", "v1.2.0", "abc1234"]);
  });

  it("moves a tag that already exists only when the request forces it", () => {
    const run = (force: boolean, lightweight: boolean): string[] | undefined => {
      const host = new StubHost();
      const core = new CommitsCore(host);
      core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
      core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
      core.receivePageJson(JSON.stringify({
        command: "addTag", repo: "C:/repo", tagName: "v1.2.0", commitHash: "abc1234",
        lightweight, message: "moved", force,
      }));
      return host.gitRequests.at(-1)?.args;
    };

    expect(run(true, true)).toEqual(["tag", "-f", "v1.2.0", "abc1234"]);
    expect(run(true, false)).toEqual(["tag", "-f", "-a", "v1.2.0", "abc1234", "-m", "moved"]);
    expect(run(false, true)).toEqual(["tag", "v1.2.0", "abc1234"]);
  });

  it("reports a failure to tag rather than claiming it worked", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    core.receivePageJson(JSON.stringify({
      command: "addTag", repo: "C:/repo", tagName: "v1", commitHash: "abc", lightweight: true, message: "",
    }));

    failGitAt(host, core, 0, "fatal: tag 'v1' already exists");

    const reply = host.sent
      .map(([, message]) => message as { command: string; status?: string | null })
      .find((message) => message.command === "addTag");
    expect(reply?.status).toContain("already exists");
  });

  it("starts a tool that needs no diff without asking Git anything", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    const gitBefore = host.gitRequests.length;

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code", args: ["-n", "C:/repo"],
    }));

    expect(host.gitRequests.length).toBe(gitBefore);
    expect(host.osRequests.at(-1)).toEqual({
      requestId: expect.any(Number),
      action: "run-tool",
      value: "code\n\n\n\n\n-n\nC:/repo",
    });
  });

  it("reads both revisions before handing a diff tool anything", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    const osBefore = host.osRequests.length;

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code",
      args: ["--diff", "{left}", "{right}"],
      diff: {
        oldFilePath: "src/a.ts", newFilePath: "src/a.ts",
        fromHash: "aaa", toHash: "bbb", type: "M",
      },
    }));

    expect(host.gitRequests.slice(-2).map((request) => request.args)).toEqual([
      ["show", "aaa:src/a.ts"],
      ["show", "bbb:src/a.ts"],
    ]);
    // One side is not enough: the tool takes two files or none.
    completeGitAt(host, core, host.gitRequests.length - 2, "old");
    expect(host.osRequests.length).toBe(osBefore);

    completeGitAt(host, core, host.gitRequests.length - 1, "new");
    expect(host.osRequests.at(-1)).toEqual({
      requestId: expect.any(Number),
      action: "run-tool",
      value: "code\na.ts\nb2xk\na.ts\nbmV3\n--diff\n{left}\n{right}",
    });
  });

  it("compares a commit against its parent, the way the built-in panel does", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code",
      args: ["{left}", "{right}"],
      diff: {
        oldFilePath: "a.ts", newFilePath: "a.ts",
        fromHash: "ccc", toHash: "ccc", type: "M",
      },
    }));

    // Equal hashes mean "this commit against what came before it", so the
    // parent is looked up before either side can be read.
    expect(host.gitRequests.at(-1)?.args).toEqual(["rev-list", "--parents", "-n", "1", "ccc"]);
    completeGitAt(host, core, host.gitRequests.length - 1, "ccc parentsha");

    expect(host.gitRequests.slice(-2).map((request) => request.args)).toEqual([
      ["show", "parentsha:a.ts"],
      ["show", "ccc:a.ts"],
    ]);
  });

  it("keeps each side's own name, so a rename reaches the tool as one", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code",
      args: ["{left}", "{right}"],
      diff: {
        oldFilePath: "old/name.ts", newFilePath: "new/name.ts",
        fromHash: "aaa", toHash: "bbb", type: "R",
      },
    }));

    expect(host.gitRequests.slice(-2).map((request) => request.args)).toEqual([
      ["show", "aaa:old/name.ts"],
      ["show", "bbb:new/name.ts"],
    ]);
  });

  it("hands an added file an empty left side rather than asking Git for one", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code",
      args: ["{left}", "{right}"],
      diff: {
        oldFilePath: "added.ts", newFilePath: "added.ts",
        fromHash: "aaa", toHash: "bbb", type: "A",
      },
    }));

    // Only the new revision is read; the old one does not exist to read.
    expect(host.gitRequests.at(-1)?.args).toEqual(["show", "bbb:added.ts"]);
    completeGitAt(host, core, host.gitRequests.length - 1, "new");

    expect(host.osRequests.at(-1)).toEqual({
      requestId: expect.any(Number),
      action: "run-tool",
      value: "code\nadded.ts\n\nadded.ts\nbmV3\n{left}\n{right}",
    });
  });

  it("reports a revision it could not read, once rather than per side", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    const osBefore = host.osRequests.length;

    core.receivePageJson(JSON.stringify({
      command: "runTool", repo: "C:/repo", program: "code",
      args: ["--diff", "{left}", "{right}"],
      diff: {
        oldFilePath: "src/gone.ts", newFilePath: "src/gone.ts",
        fromHash: "aaa", toHash: "bbb", type: "M",
      },
    }));
    failGitAt(host, core, host.gitRequests.length - 2, "fatal: path does not exist");
    failGitAt(host, core, host.gitRequests.length - 1, "fatal: path does not exist");

    const replies = host.sent
      .map(([, message]) => message as { command: string; status?: string | null })
      .filter((message) => message.command === "runTool");
    expect(replies).toHaveLength(1);
    expect(replies[0].status).toContain("does not exist");
    expect(host.osRequests.length).toBe(osBefore);
  });

  it("refuses a tool run that names no program", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
    const osBefore = host.osRequests.length;

    core.receivePageJson(JSON.stringify({ command: "runTool", repo: "C:/repo", program: "", args: [] }));

    expect(host.osRequests.length).toBe(osBefore);
    expect(host.sent).toContainEqual(["main", { command: "runTool", status: "No tool is configured." }]);
  });

  it("rereads history after refs move outside the app", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);
    const cold = loadCommitsOnce(host, core);
    const cached = loadCommitsOnce(host, core);

    core.receiveWatchEvent({
      requestId: 1,
      kind: "full",
      repository: "C:/repo",
      path: "C:/repo/.git/refs/heads/main",
    });
    const afterEvent = loadCommitsOnce(host, core);

    expect(cached).toBeLessThan(cold);
    expect(afterEvent).toBe(cold);
  });

  it("keeps its cached history when only the working tree changed", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);
    loadCommitsOnce(host, core);
    const cached = loadCommitsOnce(host, core);

    core.receiveWatchEvent({
      requestId: 1,
      kind: "lightweight",
      repository: "C:/repo",
      path: "C:/repo/src/main.ts",
    });

    // Saving a file cannot change what is committed, so the history stands.
    expect(loadCommitsOnce(host, core)).toBe(cached);
  });

  it("rereads history after an action this app ran", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);
    const cold = loadCommitsOnce(host, core);
    const cached = loadCommitsOnce(host, core);

    core.receivePageJson(JSON.stringify({
      command: "addTag", repo: "C:/repo", tagName: "v1", commitHash: "abc",
      lightweight: true, message: "",
    }));
    while (pendingGit(host, core)) {
      // Let the tag command complete, which is what invalidates.
    }

    expect(cached).toBeLessThan(cold);
    expect(loadCommitsOnce(host, core)).toBe(cold);
  });

  it("ignores malformed page JSON", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson("{not json");
    expect(host.logs).toContainEqual(["warn", "ignored malformed page JSON"]);
  });

  it("subscribes to the refresh topics the watcher publishes on", () => {
    const host = new StubHost();
    new CommitsCore(host).start();

    expect(host.topics).toContain("repo/full-refresh");
    expect(host.topics).toContain("repo/lightweight-refresh");
  });

  it("watches a repository once it is the one on screen", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    expect(host.watchRequests).toContainEqual({
      requestId: 1,
      action: "start",
      repository: "C:/repo",
    });
  });

  it("stops watching the repository it leaves before watching the next", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/one" }));
    completeFindRepositories(host, core, ["C:/one"]);

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/two" }));
    completeFindRepositories(host, core, ["C:/two"]);

    expect(host.watchRequests.map((request) => [request.action, request.repository])).toEqual([
      ["start", "C:/one"],
      ["stop", "C:/one"],
      ["start", "C:/two"],
    ]);
  });

  it("does not restart the watch when the same repository is selected again", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    expect(host.watchRequests.filter((request) => request.action === "start")).toHaveLength(1);
  });

  it("rereads everything when the refs moved outside the app", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    core.receiveWatchEvent({
      requestId: 1,
      kind: "full",
      repository: "C:/repo",
      path: "C:/repo/.git/refs/heads/main",
    });

    expect(host.sent).toContainEqual(["main", { command: "refresh", scope: "all" }]);
  });

  it("rereads only the working tree when a file changed on disk", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    core.receiveWatchEvent({
      requestId: 1,
      kind: "lightweight",
      repository: "C:/repo",
      path: "C:/repo/src/main.ts",
    });

    expect(host.sent).toContainEqual(["main", { command: "refresh", scope: "worktree" }]);
  });

  it("ignores a watch event left over from a repository it no longer watches", () => {
    const host = new StubHost();
    const core = new CommitsCore(host);
    core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
    core.receivePageJson(JSON.stringify({ command: "standaloneOpenRepository", path: "C:/repo" }));
    completeFindRepositories(host, core, ["C:/repo"]);

    core.receiveWatchEvent({
      requestId: 99,
      kind: "full",
      repository: "C:/gone",
      path: "C:/gone/.git/HEAD",
    });

    expect(
      host.sent.some(([, message]) => (message as { command?: string }).command === "refresh")
    ).toBe(false);
  });
});

/**
 * Runs one loadCommits request and returns how many git commands it cost.
 *
 * That count is the observable for the cache: a cold read runs the log, the
 * refs and status, while a cached one runs status alone. Comparing two pairs
 * would prove nothing -- each pair is one cold read and one cached read either
 * way -- so the reads are measured singly.
 */
function loadCommitsOnce(host: StubHost, core: CommitsCore): number {
  const before = host.gitRequests.length;
  core.receivePageJson(JSON.stringify({
    command: "loadCommits", repo: "C:/repo", branchName: "main",
    maxCommits: 50, showRemoteBranches: false, hard: false,
  }));
  // Answer whatever the read asked for; empty output is enough, because the
  // test measures how many commands ran rather than what they returned.
  while (pendingGit(host, core)) {
    // completeGitAt resolves them in order until none is outstanding.
  }
  return host.gitRequests.length - before;
}

/** Completes the oldest unanswered git request, or reports there is none. */
function pendingGit(host: StubHost, core: CommitsCore): boolean {
  const index = host.answeredGitRequests ?? 0;
  if (index >= host.gitRequests.length) {
    return false;
  }
  host.answeredGitRequests = index + 1;
  completeGitAt(host, core, index, "");
  return true;
}

/** Answers the newest repository scan the way the host reports what it found. */
function completeFindRepositories(host: StubHost, core: CommitsCore, paths: readonly string[]): void {
  const request = [...host.osRequests]
    .reverse()
    .find((candidate) => (candidate as { action: RepoOsAction }).action === "find-repositories") as
    | { requestId: number }
    | undefined;
  if (request === undefined) throw new Error("missing find-repositories request");
  core.receiveOsResult({
    requestId: request.requestId,
    accepted: paths.length > 0,
    value: paths.join("\n"),
    error: "",
  });
}

/** The `command` field of a message the core sent, for filtering the log. */
function commandOf(message: unknown): string {
  return typeof message === "object" && message !== null && "command" in message
    ? String((message as { command: unknown }).command)
    : "";
}

function completeGit(host: StubHost, core: CommitsCore, command: string, stdout: string): void {
  const request = host.gitRequests.find((candidate) => candidate.args[0] === command);
  if (request === undefined) throw new Error(`missing ${command} request`);
  const result: GitResult = {
    requestId: request.requestId,
    status: "completed",
    exitCode: 0,
    stdout: new TextEncoder().encode(stdout),
    stderr: new Uint8Array(),
  };
  core.receiveGitResult(result);
}

function completeGitAt(
  host: StubHost,
  core: CommitsCore,
  index: number,
  stdout: string,
  exitCode = 0,
): void {
  const request = host.gitRequests[index];
  if (request === undefined) throw new Error(`missing git request ${index}`);
  core.receiveGitResult({
    requestId: request.requestId,
    status: "completed",
    exitCode,
    stdout: new TextEncoder().encode(stdout),
    stderr: new Uint8Array(),
  });
}

/** Fails a request the way the native service reports a Git error. */
function failGitAt(host: StubHost, core: CommitsCore, index: number, stderr: string): void {
  const request = host.gitRequests[index];
  if (request === undefined) throw new Error(`missing git request ${index}`);
  core.receiveGitResult({
    requestId: request.requestId,
    status: "completed",
    exitCode: 128,
    stdout: new Uint8Array(),
    stderr: new TextEncoder().encode(stderr),
  });
}

/** One file of one commit, which is what a single click in the file tree sends. */
function fullDiffRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    command: "fullDiffContent",
    repo: "C:/repo",
    fromHash: "abc1234",
    toHash: "abc1234",
    oldFilePath: "src/a.ts",
    newFilePath: "src/a.ts",
    type: "M",
    ...overrides,
  };
}

function fullDiffReply(host: StubHost): unknown {
  return host.sent
    .map(([, message]) => message as { command: string })
    .find((message) => message.command === "fullDiffContent");
}

it("rescans after an update even when an older status scan is still running", () => {
  const host = new StubHost();
  host.paths = ["C:/repo"];
  const core = new CommitsCore(host);
  core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
  core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
  core.receivePageJson(JSON.stringify({ command: "submoduleUpdate" }));
  const updateIndex = host.gitRequests.findIndex((request) => request.args[1] === "update");
  completeGitAt(host, core, updateIndex, "");
  completeGit(host, core, "submodule", "-" + "a".repeat(40) + " vendor/lib");
  const scans = host.gitRequests.filter((request) => request.args[1] === "status");
  expect(scans).toHaveLength(2);
  completeGitAt(host, core, host.gitRequests.indexOf(scans[1]), " " + "a".repeat(40) + " vendor/lib (main)");
  expect(host.sent.at(-1)).toEqual(["main", {
    command: "submoduleStatus", repo: "C:/repo",
    submodules: [{ path: "vendor/lib", state: "upToDate" }],
  }]);
});

it("updates a named uninitialized row without selecting its empty directory", () => {
  const host = new StubHost();
  host.paths = ["C:/repo", "C:/other"];
  const core = new CommitsCore(host);
  core.receivePageJson(JSON.stringify({ command: "standaloneReady" }));
  core.receivePageJson(JSON.stringify({ command: "standaloneViewReady" }));
  core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/repo" }));
  core.receivePageJson(JSON.stringify({ command: "submoduleStatus" }));
  const scan = host.gitRequests.findIndex((request) => request.cwd === "C:/repo" && request.args[1] === "status");
  completeGitAt(host, core, scan, "-" + "a".repeat(40) + " vendor/lib");
  core.receivePageJson(JSON.stringify({ command: "selectRepo", repo: "C:/other" }));
  core.receivePageJson(JSON.stringify({ command: "submoduleUpdate", repo: "C:/repo/vendor/lib" }));
  expect(host.gitRequests.find((request) => request.args[1] === "update")?.cwd).toBe("C:/repo");
});
