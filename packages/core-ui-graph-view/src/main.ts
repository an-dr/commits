/**
 * The graph page's entry: starts the view or a review surface, applies live
 * settings, and routes the host's messages to the view.
 */
import type { GitCommandStatus } from "@an-dr/commits-core-protocol/git";
import { initActivityIndicator, noteActivityResponse } from "@an-dr/commits-core-ui-widgets/activityIndicator";
import { configureWidgets } from "@an-dr/commits-core-ui-widgets/widgetSettings";
import { hideContextMenuIfOpen, isContextMenuOpen, showContextMenu } from "@an-dr/commits-core-ui-widgets/contextMenu";
import { isDialogOpen, showErrorDialog } from "@an-dr/commits-core-ui-widgets/dialog";
import { AgentProgressController } from "./agentProgress";
import { observeExternalUrls } from "./observers/urlEvents";
import { loadWebviewState, sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { generateGitFileTree } from "./commitFiles";
import { GitGraphView, hideDialogAndContextMenu } from "./graphView";
import type { Config } from "@an-dr/commits-core-ui-widgets/webviewTypes";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";
import type * as GG from "@an-dr/commits-core-protocol/types";

// Mutable so `applyLiveSettings` can rebind the chord without tearing down
// and re-registering `observeRefreshShortcut`'s own listener.
let refreshShortcutKey = viewState.refreshShortcutKey;

/**
 * Refreshes on the configured Ctrl/Cmd chord. Registered on the document
 * because the panel has no single focusable root, and skipped while a text
 * field has focus so it cannot swallow a keystroke meant for typing.
 */
function observeRefreshShortcut(view: GitGraphView) {
  document.addEventListener("keydown", (e) => {
    if (refreshShortcutKey === null) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === refreshShortcutKey) {
      view.refresh(true);
      e.preventDefault();
      e.stopPropagation();
    }
  });
}

/** The refresh chord as the user would press it, or null without one. */
function refreshShortcut(): string | null {
  if (refreshShortcutKey === null) {
    return null;
  }
  return `${navigator.platform.startsWith("Mac") ? "Cmd" : "Ctrl"}+${refreshShortcutKey.toUpperCase()}`;
}

// Excludes `grid`: `renderGraph()` recomputes its y/offsetY from live
// DOM measurements on every render, so a config update must leave whatever
// is already on `this.config.grid` alone rather than resetting it to a
// stale default between updateConfig() and the next render pass.
function configFromViewState(): Omit<Config, "grid"> {
  return {
    committedVisual: viewState.committedVisual,
    avatarMode: viewState.avatarMode,
    avatarSize: viewState.avatarSize,
    avatarShape: viewState.avatarShape,
    fetchAvatars: viewState.fetchAvatars,
    graphColours: viewState.graphColours,
    graphStyle: viewState.graphStyle,
    initialLoadCommits: viewState.initialLoadCommits,
    loadMoreCommits: viewState.loadMoreCommits,
    showCurrentBranchByDefault: viewState.showCurrentBranchByDefault
  };
}

// Density is a body class so it applies to everything the stylesheet scopes
// under it, without each renderer having to know the setting.
// The first palette colour is the one the graph gives the branch most views
// open on; the side panels' count badges wear it so they read as part of the
// graph rather than as a second accent.
function applyGraphPrimaryColour(colours: readonly string[]) {
  document.body.style.setProperty("--git-graph-primary", colours[0] ?? "#6ba2f2");
}

function applyUiDensity(density: GG.GitGraphViewState["uiDensity"]) {
  document.body.classList.remove("compactUi", "extraCompactUi");
  if (density === "Normal") {
    document.body.classList.add("compactUi");
  } else if (density === "Compact") {
    document.body.classList.add("compactUi", "extraCompactUi");
  }
}

/** Hands the page's settings to everything outside the view that reads them. */
function applyPageSettings() {
  configureWidgets(viewState);
  applyUiDensity(viewState.uiDensity);
  applyGraphPrimaryColour(viewState.graphColours);
  document.body.classList.toggle("newGraphVisual", viewState.experimentalNewGraphVisual);
}
applyPageSettings();

let gitGraph!: GitGraphView;
let agentProgress!: AgentProgressController;

/** Builds the view. The host installs its transport before calling this. */
export function startCommitsView() {
  // Before the view is built, so the loads its constructor starts are the
  // first thing the activity light reports rather than the first it misses.
  initActivityIndicator({ onRefresh: () => gitGraph?.refresh(true), shortcut: refreshShortcut });
  gitGraph = new GitGraphView(
    viewState.repos,
    viewState.lastActiveRepo,
    { ...configFromViewState(), grid: { x: 16, y: 24, offsetX: 8, offsetY: 12 } },
    loadWebviewState()
  );
  agentProgress = new AgentProgressController();
  observeExternalUrls();
  observeRefreshShortcut(gitGraph);
}

/**
 * Re-applies the current global `viewState` to the already-built view, for a
 * host that lets settings take effect without reopening the page. No-op
 * before `startCommitsView` has run.
 */
export function applyLiveSettings(): void {
  applyPageSettings();
  refreshShortcutKey = viewState.refreshShortcutKey;
  gitGraph?.updateConfig(configFromViewState());
  // The button set is read from settings too -- a tool configured a moment ago
  // belongs on the bar now, not after the next branch load.
  gitGraph?.renderToolbar();
  gitGraph?.syncLayout();
  gitGraph?.refresh(false);
}

/** Shows a view that was asked for outside the page, on top of whatever is open. */
function showView(asked: GG.AskedView) {
  if (asked.view === "progress") {
    gitGraph.reviews.closeList();
    agentProgress.openView();
    return;
  }
  agentProgress.closeView();
  if (asked.view === "review") {
    void gitGraph.reviews.show(asked.review);
  } else {
    gitGraph.reviews.showAll();
  }
}

/* Command Processing */
window.addEventListener("message", (event) => {
  const msg: GG.ResponseMessage = event.data;
  noteActivityResponse(msg);
  switch (msg.command) {
    case "addTag":
      refreshGraphOrDisplayError(msg.status, l10n.unableToAddTag);
      break;
    case "checkoutBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToCheckoutBranch);
      break;
    case "checkoutCommit":
      refreshGraphOrDisplayError(msg.status, l10n.unableToCheckoutCommit);
      break;
    case "cherrypickCommit":
      refreshGraphOrDisplayError(msg.status, l10n.unableToCherryPick);
      break;
    case "commitDetails":
      if (gitGraph.composer.consumeAmendDetails(msg.commitDetails)) {
        break;
      }
      if (msg.commitDetails === null) {
        showErrorDialog(l10n.unableToLoadCommitDetails, null, null);
      } else {
        gitGraph.renderCommitDetails(
          msg.commitDetails,
          generateGitFileTree(msg.commitDetails.fileChanges)
        );
      }
      break;
    case "copyToClipboard":
      if (msg.success === false) {
        let typeLabel: Record<string, string> = {
          "Commit Hash": l10n.typeCommitHash,
          "Tag Name": l10n.typeTagName,
          "Branch Name": l10n.typeBranchName,
          "Selection": l10n.typeSelection
        };
        showErrorDialog(
          l10n.unableToCopyToClipboard.replace("{0}", typeLabel[msg.type] ?? msg.type),
          null,
          null
        );
      }
      break;
    case "createBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToCreateBranch);
      break;
    case "deleteBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToDeleteBranch);
      break;
    case "pruneLocalBranches":
      refreshGraphOrDisplayError(msg.status, l10n.pruneBranchesError);
      break;
    case "deleteTag":
      refreshGraphOrDisplayError(msg.status, l10n.unableToDeleteTag);
      break;
    case "agentProgress":
      agentProgress.receive(msg.report);
      break;
    case "agentInstructions":
      if (msg.status !== null) {
        showErrorDialog(l10n.progressTitle, msg.status, null);
      }
      break;
    case "showView":
      showView(msg);
      break;
    case "reviewsChanged":
      void gitGraph.reviews.refresh();
      break;
    case "fetchAvatar":
      gitGraph.loadAvatar(msg.email, msg.image);
      break;
    case "loadBranches":
      gitGraph.loadBranches(
        msg.branches,
        msg.head,
        msg.hard,
        msg.isRepo,
        {
          upstreams: msg.upstreams ?? {},
          remotes: msg.remotes ?? {},
          defaultRemote: msg.defaultRemote ?? null
        },
        msg.tags ?? [],
        msg.aheadBehind ?? null
      );
      break;
    case "repoInProgress":
      gitGraph.renderRepoInProgress(msg.state);
      break;
    case "submoduleStatus":
      gitGraph.renderSubmodules(msg.repo, msg.submodules);
      break;
    case "submoduleUpdate":
      gitGraph.afterSubmoduleUpdate(msg.status);
      break;
    case "inProgressAction":
      if (msg.status === null) {
        // Continuing or aborting changes history, but the user is watching the
        // same rows: reread without discarding where they were.
        gitGraph.refresh(false);
      } else {
        showErrorDialog(l10n.repoInProgressActionFailed, msg.status, null);
      }
      break;
    case "commitComparison":
      gitGraph.renderComparison(msg.fileChanges, msg.error);
      break;
    case "fullDiffContent":
      gitGraph.renderFullDiff(msg);
      break;
    case "loadCommits":
      if (msg.error !== undefined) {
        gitGraph.commitsFailed(msg.error, msg.hard);
      } else {
        gitGraph.loadCommits(msg.commits, msg.head, msg.moreCommitsAvailable, msg.hard);
      }
      break;
    case "commitFileStats":
      gitGraph.receiveCommitFileStats(msg);
      break;
    case "commitStats":
      gitGraph.receiveCommitStats(msg);
      break;
    case "remoteTags":
      gitGraph.receiveRemoteTags(msg.repo, msg.tags);
      break;
    case "loadRepos":
      gitGraph.loadRepos(msg.repos, msg.lastActiveRepo);
      break;
    case "workingTreeChanges":
      gitGraph.renderWorkingTreeChanges(msg.changes, msg.error);
      break;
    case "stageFiles":
      gitGraph.afterWorkingTreeAction(msg.status, l10n.changesUnableToStage);
      break;
    case "unstageFiles":
      gitGraph.afterWorkingTreeAction(msg.status, l10n.changesUnableToUnstage);
      break;
    case "discardFiles":
      gitGraph.afterWorkingTreeAction(msg.status, l10n.changesUnableToDiscard);
      break;
    case "commitChanges":
      gitGraph.afterCommit(msg.status);
      break;
    case "authorIdentity":
      gitGraph.renderAuthorIdentity(msg.name, msg.email, msg.nameScope, msg.error);
      break;
    case "setAuthorIdentity":
      gitGraph.afterSetAuthorIdentity(msg.status);
      break;
    case "mergeBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToMergeBranch);
      break;
    case "mergeCommit":
      refreshGraphOrDisplayError(msg.status, l10n.unableToMergeCommit);
      break;
    case "pushTag":
      refreshGraphOrDisplayError(msg.status, l10n.unableToPushTag);
      break;
    case "pushBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToPushBranch);
      break;
    case "addRemote":
      refreshGraphOrDisplayError(msg.status, l10n.unableToAddRemote);
      break;
    case "renameRemote":
      refreshGraphOrDisplayError(msg.status, l10n.unableToRenameRemote);
      break;
    case "removeRemote":
      refreshGraphOrDisplayError(msg.status, l10n.unableToRemoveRemote);
      break;
    case "setRemoteUrl":
      refreshGraphOrDisplayError(msg.status, l10n.unableToSetRemoteUrl);
      break;
    case "setDefaultRemote":
      refreshGraphOrDisplayError(msg.status, l10n.unableToSetDefaultRemote);
      break;
    case "renameBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToRenameBranch);
      break;
    case "refresh":
      // Soft on purpose: a change from outside the app must not throw away the
      // scroll position or the commit the user was reading.
      if (msg.scope !== "worktree") {
        gitGraph.refresh(false);
      }
      gitGraph.refreshWorkingTreeIfOpen();
      break;
    case "remoteOperation": {
      const remoteOperationErrors = { fetch: l10n.unableToFetch, pull: l10n.unableToPull, push: l10n.unableToPush };
      refreshGraphOrDisplayError(msg.status, remoteOperationErrors[msg.operation]);
      break;
    }
    case "pullBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToPull);
      break;
    case "deleteRemoteBranch":
      refreshGraphOrDisplayError(msg.status, l10n.unableToDeleteRemoteBranch);
      break;
    case "rebase":
      refreshGraphOrDisplayError(msg.status, l10n.unableToRebase);
      break;
    case "runTool":
      // Nothing in the repository changed, so there is nothing to reread; only
      // a failure is worth interrupting for.
      if (msg.status !== null) {
        showErrorDialog(l10n.unableToRunTool, msg.status, null);
      }
      break;
    case "cleanWorkingTree":
      refreshGraphOrDisplayError(msg.status, l10n.cleanWorkingTreeError);
      break;
    case "resetToCommit":
      refreshGraphOrDisplayError(msg.status, l10n.unableToReset);
      break;
    case "revertCommit":
      refreshGraphOrDisplayError(msg.status, l10n.unableToRevert);
      break;
    case "viewDiff":
      if (msg.success === false) {
        showErrorDialog(l10n.unableToViewDiff, null, null);
      }
      break;
    case "openExternalUrl":
      if (msg.error !== null) {
        showErrorDialog(l10n.unableToOpenUrl, msg.error, null);
      }
      break;
  }
});

/**
 * Closes out a Git action the user ran from the graph: its error, or a reread.
 *
 * The reread is soft. Every ref action in the view arrives here, and a hard one
 * would replace the table with a loading state and throw away the scroll
 * position and the open commit each time a tag or branch changed. An expanded
 * commit that the action removed is dropped by the load itself.
 */
function refreshGraphOrDisplayError(status: GitCommandStatus, errorMessage: string) {
  if (status === null) {
    gitGraph.refresh(false);
  } else {
    showErrorDialog(errorMessage, status, null);
  }
}

/* Utils */

/* Context Menu */

/* Global Listeners */
document.addEventListener("keyup", (e) => {
  if (e.key !== "Escape") {
    return;
  }
  // Escape unwinds one layer at a time, innermost first, so it never throws
  // away more than the user asked it to.
  if (isDialogOpen() || isContextMenuOpen()) {
    hideDialogAndContextMenu();
    return;
  }
  gitGraph.dismissTopLayer();
});
document.addEventListener("click", hideContextMenuIfOpen);
document.addEventListener("mouseleave", hideContextMenuIfOpen);
/**
 * Falls back for any right-click none of the app's own context menus already
 * claimed (they each call preventDefault() themselves via showContextMenu,
 * which runs first during bubbling since they're bound closer to the
 * target). Selected text gets a minimal Copy-only menu; anything else is
 * swallowed outright, so the host's native context menu (Print, Send tab to
 * your devices, …) never appears.
 */
document.addEventListener("contextmenu", (e) => {
  if (e.defaultPrevented) return;
  hideContextMenuIfOpen();
  const selectedText = window.getSelection()?.toString() ?? "";
  if (selectedText !== "") {
    showContextMenu(
      <MouseEvent>e,
      [{ title: l10n.copySelection, onClick: () => sendMessage({ command: "copyToClipboard", type: "Selection", data: selectedText }) }],
      <HTMLElement>e.target
    );
  } else {
    e.preventDefault();
  }
});

