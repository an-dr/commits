import { type Action, runAction, workingTreeChanges } from "@an-dr/commits-core-backend/coreHost";
import { createGit, GitClient } from "@an-dr/commits-core-backend/gitClient";
import { authorIdentity } from "@an-dr/commits-core-backend/queries/authorIdentity";
import { commitComparison } from "@an-dr/commits-core-backend/queries/commitComparison";
import { commitDetails } from "@an-dr/commits-core-backend/queries/commitDetails";
import { commitFileStats } from "@an-dr/commits-core-backend/queries/commitFileStats";
import { fullDiffContent } from "@an-dr/commits-core-backend/queries/fullDiffContent";
import { submoduleStatus } from "@an-dr/commits-core-backend/queries/submoduleStatus";
import { reviewGit } from "@an-dr/commits-core-backend/reviews/reviewGit";
import { reviewStore } from "@an-dr/commits-core-backend/reviews/reviewStore";
import { abbrevCommit } from "@an-dr/commits-core-backend/utils/string";
import type { AgentInstructionsAction } from "@an-dr/commits-core-protocol/agentReport";
import { GitFileChangeType } from "@an-dr/commits-core-protocol/git";
import type {
  AskedView,
  CoveringView,
  RequestMessage,
  ResponseMessage
} from "@an-dr/commits-core-protocol/types";
import * as vscode from "vscode";

import { AvatarManager } from "@/avatarManager";
import { Config } from "@/config";
import { EXTENSION_ID } from "@/constant/const";
import { DataSource } from "@/dataSource";
import { encodeDiffDocUri } from "@/diffDocProvider";
import { WebviewBridge } from "@/extension/webviewBridge";
import { ExtensionState } from "@/extensionState";
import { GitStatusMonitor } from "@/gitStatusMonitor";
import { copyToClipboard } from "@/host/clipboard";
import { logger } from "@/host/logger";
import { RepoFileWatcher } from "@/repoFileWatcher";
import { RepoManager } from "@/repoManager";
import {
  archive,
  getRelativeTimeDiff,
  openExtensionSettings,
  openExternalUrl,
  openFile,
  viewFileAtRevision,
  viewScm,
  viewSubmoduleDiff
} from "@/utils";

function viewDiff(
  repo: string,
  commitHash: string,
  oldFilePath: string,
  newFilePath: string,
  type: GitFileChangeType
): Promise<boolean> {
  const abbrevHash = abbrevCommit(commitHash);
  const pathComponents = newFilePath.split("/");
  const title =
    pathComponents[pathComponents.length - 1] +
    " (" +
    (type === "A"
      ? vscode.l10n.t("Added in {0}", abbrevHash)
      : type === "D"
        ? vscode.l10n.t("Deleted in {0}", abbrevHash)
        : abbrevCommit(commitHash) + "^ ↔ " + abbrevCommit(commitHash)) +
    ")";
  return new Promise<boolean>((resolve) => {
    vscode.commands
      .executeCommand(
        "vscode.diff",
        encodeDiffDocUri(repo, oldFilePath, commitHash + "^"),
        encodeDiffDocUri(repo, newFilePath, commitHash),
        title,
        { preview: true }
      )
      .then(() => resolve(true))
      .then(() => resolve(false));
  });
}

/** The page messages the shared core carries out. Remote operations go through the public commands. */
const ACTIONS = [
  "addRemote",
  "addTag",
  "checkoutBranch",
  "checkoutCommit",
  "cherrypickCommit",
  "cleanWorkingTree",
  "commitChanges",
  "createBranch",
  "deleteBranch",
  "deleteRemoteBranch",
  "deleteTag",
  "discardFiles",
  "inProgressAction",
  "mergeBranch",
  "mergeCommit",
  "pruneLocalBranches",
  "pullBranch",
  "pushBranch",
  "pushTag",
  "rebase",
  "removeRemote",
  "renameBranch",
  "renameRemote",
  "resetToCommit",
  "revertCommit",
  "setAuthorIdentity",
  "setDefaultRemote",
  "setRemoteUrl",
  "stageFiles",
  "submoduleUpdate",
  "unstageFiles"
] as const satisfies readonly Action["command"][];

export function registerMessageHandlers(
  bridge: WebviewBridge,
  deps: {
    config: Config;
    gitClient: GitClient;
    dataSource: DataSource;
    gitStatusMonitor: GitStatusMonitor;
    repoManager: RepoManager;
    extensionState: ExtensionState;
    avatarManager: AvatarManager;
    repoFileWatcher: RepoFileWatcher;
    /**
     * Runs a remote operation, supplied by the caller that owns askpass, and
     * answers with Git's failure text or null.
     */
    runRemoteOperation: (operation: "fetch" | "pull" | "push") => Promise<string | null>;
    /**
     * Called before this view's own repository selection becomes the active
     * repository, so the caller does not echo it back to the view.
     */
    onViewSelectedRepo?: (repo: string) => void;
    /** Called when a view opens over the graph, and when it closes. */
    onViewOpen?: (view: CoveringView, open: boolean) => void;
    /** Called when the page asks for a view that another page has. */
    onShowView?: (asked: AskedView) => void;
    /** Called when the page asks what an AI agent reports. */
    onAgentProgressAsked?: () => void;
    /** Called when the page asks to install, update, or remove Commits AI instructions. */
    onAgentInstructions?: (action: AgentInstructionsAction) => Promise<string | null>;
    /** Called after a review file was written or deleted, so other surfaces refresh their marks. */
    onReviewsChanged?: () => void;
  }
) {
  const {
    config,
    gitClient,
    dataSource,
    gitStatusMonitor,
    repoManager,
    extensionState,
    avatarManager,
    repoFileWatcher
  } = deps;

  let currentRepo: string | null = null;

  function registerAction<T extends RequestMessage["command"]>(
    command: T,
    handler: (msg: Extract<RequestMessage, { command: T }>) => Promise<void>
  ) {
    bridge.onMessage(command, async (msg) => {
      let status: string | null = null;
      try {
        await handler(msg);
      } catch (e: unknown) {
        status = e instanceof Error ? e.message : String(e);
      }
      bridge.post({ command, status } as ResponseMessage);
    });
  }

  // --- Action handlers ---

  for (const action of ACTIONS) {
    registerAction(action, async (msg) => {
      if (currentRepo === null) {
        throw new Error(vscode.l10n.t("No repository is selected."));
      }
      await runAction(gitClient, msg);
    });
  }
  // Tools are a desktop setting: this host configures none, so the view never
  // offers one, and a stray request gets a plain answer rather than silence.
  registerAction("runTool", async () => {
    throw new Error(vscode.l10n.t("External tools are not available in VS Code."));
  });

  // --- Query handlers ---

  bridge.onMessage("authorIdentity", async () => {
    bridge.post({ command: "authorIdentity", ...(await authorIdentity(gitClient.getInstance())) });
  });
  bridge.onMessage("workingTreeChanges", async () => {
    bridge.post({
      command: "workingTreeChanges",
      ...(await workingTreeChanges(gitClient))
    });
  });

  bridge.onMessage("submoduleStatus", async () => {
    if (currentRepo === null) {
      return;
    }
    bridge.post({
      command: "submoduleStatus",
      repo: currentRepo,
      submodules: await submoduleStatus(gitClient.getInstance())
    });
  });

  bridge.onMessage("loadCommits", async (msg) => {
    bridge.post({
      command: "loadCommits",
      ...(await dataSource.loadCommits({
        branchName: msg.branchName,
        branches: msg.branches,
        maxCommits: msg.maxCommits,
        showRemoteBranches: msg.showRemoteBranches,
        hard: msg.hard,
        dateType: config.dateType(),
        showUncommittedChanges: config.showUncommittedChanges()
      }))
    });
  });

  bridge.onMessage("commitStats", async ({ requestId, hashes, download }) => {
    bridge.post({
      command: "commitStats",
      requestId,
      stats: await dataSource.commitStats(hashes, download)
    });
  });

  bridge.onMessage("remoteTags", async ({ repo }) => {
    bridge.post({ command: "remoteTags", repo, tags: await dataSource.remoteTags() });
  });

  bridge.onMessage("loadBranches", async (msg) => {
    bridge.post({
      command: "loadBranches",
      ...(await dataSource.loadBranches({
        showRemoteBranches: msg.showRemoteBranches,
        hard: msg.hard,
        currentRepo: currentRepo!,
        gitPath: config.gitPath()
      }))
    });
  });

  bridge.onMessage("repoInProgress", async () => {
    bridge.post({
      command: "repoInProgress",
      state: currentRepo === null ? null : await dataSource.getRepoInProgress(currentRepo)
    });
  });

  bridge.onMessage("commitDetails", async (msg) => {
    bridge.post({
      command: "commitDetails",
      ...(await commitDetails(gitClient.getInstance(), {
        commitHash: msg.commitHash,
        dateType: config.dateType()
      }))
    });
  });

  bridge.onMessage("commitFileStats", async ({ commitHash }) => {
    bridge.post({
      command: "commitFileStats",
      commitHash,
      stats: await commitFileStats(gitClient.getInstance(), commitHash)
    });
  });

  bridge.onMessage("reviewStore", async (msg) => {
    const { command: _command, repo, requestId, ...request } = msg;
    const answer = await reviewStore(repo, requestId, request);
    bridge.post({ command: "reviewStore", ...answer });
    if (answer.error === null && (request.op === "write" || request.op === "delete")) {
      deps.onReviewsChanged?.();
    }
  });

  bridge.onMessage("viewOpen", (msg) => {
    deps.onViewOpen?.(msg.view, msg.open);
  });

  bridge.onMessage("showView", ({ command: _command, ...asked }) => {
    deps.onShowView?.(asked);
  });

  bridge.onMessage("agentProgress", () => {
    deps.onAgentProgressAsked?.();
  });

  bridge.onMessage("agentInstructions", async (msg) => {
    const status = (await deps.onAgentInstructions?.(msg.action)) ?? null;
    bridge.post({ command: "agentInstructions", status });
  });

  bridge.onMessage("reviewGit", async (msg) => {
    const { command: _command, repo, requestId, ...request } = msg;
    bridge.post({
      command: "reviewGit",
      // A review stays open when another repository is selected, so it reads
      // its own rather than the selected one.
      ...(await reviewGit(createGit(repo, config.gitPath()), requestId, request))
    });
  });

  bridge.onMessage("commitComparison", async (msg) => {
    bridge.post({
      command: "commitComparison",
      ...(await commitComparison(gitClient.getInstance(), {
        fromHash: msg.fromHash,
        toHash: msg.toHash
      }))
    });
  });

  bridge.onMessage("fullDiffContent", async (msg) => {
    bridge.post({
      command: "fullDiffContent",
      ...(await fullDiffContent(gitClient.getInstance(), {
        repo: msg.repo,
        fromHash: msg.fromHash,
        toHash: msg.toHash,
        oldFilePath: msg.oldFilePath,
        newFilePath: msg.newFilePath,
        type: msg.type,
        staged: msg.staged
      }))
    });
  });

  // --- Infrastructure handlers ---

  bridge.onMessage("selectRepo", (msg) => {
    logger.debug(`selectRepo from a view: ${msg.repo} (this view had ${currentRepo})`);
    if (msg.repo === currentRepo) {
      return;
    }
    currentRepo = msg.repo;
    gitClient.setRepo(msg.repo);
    deps.onViewSelectedRepo?.(msg.repo);
    gitStatusMonitor.selectRepo(msg.repo);
    repoFileWatcher.start(msg.repo);
  });

  // The toolbar buttons reuse the same handlers as the palette commands, so
  // credentials, error reporting, and status refresh behave identically.
  bridge.onMessage("remoteOperation", async (msg) => {
    // The operation names a handler to invoke, so it is checked against the
    // known set rather than trusted; the type is erased over the message port.
    if (msg.operation !== "fetch" && msg.operation !== "pull" && msg.operation !== "push") {
      logger.log(`Ignoring unknown remote operation: ${String(msg.operation)}`);
      return;
    }
    bridge.post({
      command: "remoteOperation",
      operation: msg.operation,
      status: await deps.runRemoteOperation(msg.operation)
    });
  });

  bridge.onMessage("loadRepos", async (msg) => {
    if (!msg.check || !(await repoManager.checkReposExist())) {
      bridge.post({
        command: "loadRepos",
        repos: repoManager.getRepos(),
        lastActiveRepo: extensionState.getLastActiveRepo()
      });
    }
  });

  bridge.onMessage("fetchAvatar", (msg) => {
    avatarManager.fetchAvatarImage(msg.email, msg.repo, msg.commits);
  });

  bridge.onMessage("saveRepoState", (msg) => {
    repoManager.setRepoState(msg.repo, msg.state);
  });

  bridge.onMessage("setColumnVisibility", (msg) => {
    void vscode.workspace
      .getConfiguration(EXTENSION_ID)
      .update(
        "repository.commits.columnVisibility",
        msg.visibility,
        vscode.ConfigurationTarget.Global
      );
  });

  bridge.onMessage("copyToClipboard", async (msg) => {
    bridge.post({
      command: "copyToClipboard",
      type: msg.type,
      success: await copyToClipboard(msg.data)
    });
  });

  bridge.onMessage("viewDiff", async (msg) => {
    bridge.post({
      command: "viewDiff",
      success: await viewDiff(msg.repo, msg.commitHash, msg.oldFilePath, msg.newFilePath, msg.type)
    });
  });

  function registerUtilityAction<
    T extends Exclude<RequestMessage["command"], "getRelativeTimeDiff">
  >(command: T, handler: (msg: Extract<RequestMessage, { command: T }>) => Promise<string | null>) {
    bridge.onMessage(command, async (msg) => {
      bridge.post({ command, error: await handler(msg) } as ResponseMessage);
    });
  }

  registerUtilityAction("archive", (msg) => archive(msg.repo, msg.ref, dataSource));
  registerUtilityAction("viewSubmoduleDiff", (msg) =>
    viewSubmoduleDiff(msg.repo, msg.fromHash, msg.toHash, msg.filePath, dataSource)
  );
  registerUtilityAction("viewScm", () => viewScm());
  registerUtilityAction("viewFileAtRevision", (msg) =>
    viewFileAtRevision(msg.repo, msg.hash, msg.filePath)
  );
  registerUtilityAction("openFile", (msg) =>
    openFile(msg.repo, msg.filePath, msg.hash, dataSource)
  );
  registerUtilityAction("openExternalUrl", (msg) => openExternalUrl(msg.url, msg.type));
  registerUtilityAction("openExtensionSettings", () => openExtensionSettings());
  bridge.onMessage("getRelativeTimeDiff", (msg) => {
    bridge.post({
      command: "getRelativeTimeDiff",
      value: getRelativeTimeDiff(msg.unixTimestamp)
    });
  });

  return {
    onPanelShown: () => {
      currentRepo = null;
    }
  };
}
