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
import { failedQuery } from "@/core/core";
import {
  type Action,
  answerQuery,
  answerReviewStore,
  type Query,
  type Reply,
  runAction
} from "@/core/coreHost";
import { submoduleStatus } from "@/core/submoduleStatus";
import { DataSource } from "@/dataSource";
import { encodeDiffDocUri } from "@/diffDocProvider";
import { WebviewBridge } from "@/extension/webviewBridge";
import { ExtensionState } from "@/extensionState";
import { GitClient, gitClientFactory } from "@/git/gitClient";
import { GitStatusMonitor } from "@/gitStatusMonitor";
import { copyToClipboard } from "@/host/clipboard";
import { logger } from "@/host/logger";
import { abbrevCommit } from "@/lib/string";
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

/**
 * The page messages the shared core carries out. `remoteOperation`, the fetch,
 * pull, and push of the toolbar, is not here: it goes through the public commands.
 */
export const ACTIONS = [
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

/** The page messages the shared core answers. */
const QUERIES = [
  "authorIdentity",
  "commitComparison",
  "commitDetails",
  "commitFileStats",
  "commitStats",
  "fullDiffContent",
  "loadBranches",
  "loadCommits",
  "remoteTags",
  "repoInProgress",
  "reviewGit",
  "workingTreeChanges"
] as const satisfies readonly Query["command"][];

/**
 * The page shows one of these at a time and does not say which it waits for, so
 * an answer that a newer request overtook is dropped.
 */
const NEWEST_ONLY: ReadonlySet<Query["command"]> = new Set([
  "commitComparison",
  "fullDiffContent",
  "repoInProgress"
]);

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

  const latest = new Map<Query["command"], object>();
  for (const query of QUERIES) {
    bridge.onMessage(query, async (msg) => {
      latest.set(query, msg);
      // A review stays open when another repository is selected, so it reads its own.
      const client =
        msg.command === "reviewGit" ? gitClientFactory(msg.repo, config.gitPath()) : gitClient;
      const settings = {
        dateType: config.dateType(),
        showUncommittedChanges: config.showUncommittedChanges()
      };
      const reply = await answerQuery(client, msg, settings).catch((cause: unknown) => {
        // The page waits for a reply, so it gets one from a core that failed too.
        const error = cause instanceof Error ? cause.message : String(cause);
        logger.log(`${query} failed: ${error}`);
        return failedQuery<Reply<typeof query>>(msg, error);
      });
      if (reply === null) {
        return;
      }
      if (!NEWEST_ONLY.has(query) || latest.get(query) === msg) {
        bridge.post(reply);
      }
    });
  }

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

  bridge.onMessage("reviewStore", async (msg) => {
    const answer = await answerReviewStore(msg.repo, msg);
    bridge.post(answer);
    if (answer.error === null && (msg.op === "write" || msg.op === "delete")) {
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
