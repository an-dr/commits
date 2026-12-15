import { startReviewSurface } from "./reviews/reviewHost";
import type { RepoInProgressState } from "@an-dr/commits-core-protocol/git";
import type { SubmoduleView } from "@an-dr/commits-core-protocol/models";
import type {
  GitCommandStatus,
  GitCommitDetails,
  GitCommitNode,
  GitFileChange,
  GitFileChangeType,
  GitResetMode
} from "@an-dr/commits-core-protocol/git";

import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { initActivityIndicator, noteActivityResponse } from "@an-dr/commits-core-ui-widgets/activityIndicator";
import {
  BranchPanel,
  LOCAL_HEADER_KEY,
  NO_REMOTE_INFO,
  REMOTE_HEADER_PREFIX,
  TAG_PREFIX,
  type BranchPanelRemoteInfo
} from "@an-dr/commits-core-ui-widgets/branchPanel";
import { ChangesCard } from "@an-dr/commits-core-ui-widgets/changesCard";
import { closeOverlay, CommitComposer, showOverlay } from "@an-dr/commits-core-ui-widgets/commitComposer";
import { renderFilesCard } from "@an-dr/commits-core-ui-widgets/changesPanelRender";
import { CommitSelection, readSelectionGesture, stepHistory, stepVisibleRow } from "./commitSelection";
import { computeRowPitch } from "./rowPitch";
import {
  commitDetailsText,
  type DockCommit,
  relatePair,
  renderCommitDock,
  renderCommitModal,
  renderManyDock,
  renderPairDock,
  formatRelativeDate,
  sumChanges
} from "@an-dr/commits-core-ui-widgets/commitDetailsDock";
import { hideContextMenuIfOpen, isContextMenuOpen, showContextMenu } from "@an-dr/commits-core-ui-widgets/contextMenu";
import {
  dropActionsFor,
  parseDraggedRef,
  readDraggedRef,
  REF_DRAG_MIME,
  serializeDraggedRef,
  type DraggedRef,
  type DropActionKind
} from "@an-dr/commits-core-ui-widgets/dragDrop";
import {
  hideDialog,
  isDialogOpen,
  showActionRunningDialog,
  showCheckboxDialog,
  showCleanWorkingTreeDialog,
  showConfirmationDialog,
  showErrorDialog,
  showFormDialog,
  showPruneBranchesDialog,
  showRefInputDialog,
  showSelectDialog,
  showTextInputDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import { Dropdown } from "@an-dr/commits-core-ui-widgets/dropdown";
import { diffTool, openInMenuEntries, repositoryTools } from "./externalTools";
import {
  buildFileTree,
  type FileLayout,
  renderFileList,
  renderFileTree,
} from "@an-dr/commits-core-ui-widgets/fileTree";
import { filterGraph } from "./graphFilter";
import { DEFAULT_FILES_PANEL_WIDTH, FilesPanel } from "@an-dr/commits-core-ui-widgets/filesPanel";
import { FindWidget } from "@an-dr/commits-core-ui-widgets/findWidget";
import { FullDiffPanel } from "@an-dr/commits-core-ui-widgets/fullDiffPanel";
import { Graph } from "@an-dr/commits-core-ui-widgets/graph";
import { observeExternalUrls } from "./observers/urlEvents";
import { RepoInProgressBanner } from "@an-dr/commits-core-ui-widgets/repoInProgressBanner";
import { SubmoduleBanner } from "@an-dr/commits-core-ui-widgets/submoduleBanner";
import { Toolbar } from "./toolbar";
import { addListenerToClass } from "@an-dr/commits-core-ui-widgets/utils/dom";
import { animateClose, animateOpen, foldElement } from "@an-dr/commits-core-ui-widgets/utils/motion";
import { renderCommitFileRow } from "@an-dr/commits-core-ui-widgets/commitFileRow";
import { abbrevCommit, arraysEqual, ELLIPSIS } from "@an-dr/commits-core-ui-widgets/utils/git";
import { UNCOMMITTED } from "@an-dr/commits-core-ui-widgets/utils/graphConstants";
import { getVSCodeStyle, sendMessage, vscode } from "@an-dr/commits-core-ui-widgets/utils/host";
import { escapeHtml, unescapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";
import { svgIcons, toolbarIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";
import { getCommitTitleDate, getCompactCommitDate, renderCommitRows } from "@an-dr/commits-core-ui-widgets/commitRows";
import { repoDropdownOptions } from "@an-dr/commits-core-ui-widgets/repoOptions";
import { nextBranchSelection } from "./branchSelection";
import { followUpForSurface } from "./reviews/followUp";
import { ReviewsController } from "./reviews/reviewsController";

/** Asks the extension host to run a remote operation for the selected repository. */
function requestRemoteOperation(operation: "fetch" | "pull" | "push") {
  sendMessage({ command: "remoteOperation", operation });
}

class GitGraphView {
  private gitRepos: GG.GitRepoSet;
  private gitBranches: string[] = [];
  /** Last tag list rendered, so a tag-only change still refreshes the panel. */
  private gitTags: string[] = [];
  /** A branch was chosen while a load was running; run it when that finishes. */
  private branchSelectionPending = false;
  private gitBranchHead: string | null = null;
  /** Tracking and remote data, kept alongside the branch list that arrived with it. */
  private remoteInfo: BranchPanelRemoteInfo = NO_REMOTE_INFO;
  private commits: GitCommitNode[] = [];
  private commitFilterText: string = "";
  private commitHead: string | null = null;
  private commitLookup: { [hash: string]: number } = {};
  private avatars: AvatarImageCollection = {};
  private currentBranch: string | null = null;
  /**
   * Every branch the user has selected. `currentBranch` stays the first entry
   * so single-branch call sites keep working unchanged.
   */
  private currentBranches: string[] = [];
  private currentRepo!: string;

  private graph: Graph;
  private config: Config;
  private moreCommitsAvailable: boolean = false;
  private showRemoteBranches: boolean = true;
  /** The commit the details area shows, for its details window. */
  private dockCommit: DockCommit | null = null;
  /** A commit whose graph node was clicked, until its details arrive to open the window. */
  private modalPendingHash: string | null = null;
  /** Whether the user flipped the two-commit comparison's direction. */
  private comparisonSwapped = false;
  /** Whether a commit's description is folded away in the details area; remembered. */
  private dockBodyCollapsed = false;
  /** The working tree's Changes card, shared with every other host. */
  private readonly changesCard: ChangesCard;
  /** Tree or flat list, for every file card the panel shows; remembered. */
  private filesLayout: FileLayout = "tree";
  /** Re-renders whatever file card the panel shows, in the current layout. */
  private rerenderFiles: (() => void) | null = null;
  /** The commit form under the working tree; its draft survives re-reads of the tree. */
  public readonly composer: CommitComposer;
  private maxCommits: number;

  private tableElem: HTMLElement;
  /** Row a dragged ref is hovering over, highlighted until it leaves. */
  private commitDropTarget: HTMLElement | null = null;
  private findWidget: FindWidget;
  private footerElem: HTMLElement;
  private repoDropdown: Dropdown;
  private branchPanel: BranchPanel;
  private toolbar: Toolbar;
  public readonly reviews: ReviewsController;
  private readonly selection = new CommitSelection();
  /** The two commits being compared, or null when not comparing. */
  private comparison: { from: string; to: string } | null = null;
  /** Commit whose files the panel is previewing, when no row is open. */
  private previewHash: string | null = null;
  /** True while the panel shows the working tree rather than a revision. */
  private workingTreeOpen = false;
  private workingTree: GitWorkingTreeChange[] = [];
  private scrollShadowElem: HTMLElement;
  private filesPanel: FilesPanel;
  private fullDiffPanel: FullDiffPanel;
  private filesPanelWidth: number;
  private filesPanelHidden: boolean;
  private aheadBehind: { ahead: number; behind: number } | null = null;
  private repoInProgressBanner: RepoInProgressBanner;
  private submoduleBanner: SubmoduleBanner;

  private loadBranchesCallback: ((changes: boolean, isRepo: boolean) => void) | null = null;
  private loadCommitsCallback: ((changes: boolean) => void) | null = null;

  constructor(
    repos: GG.GitRepoSet,
    lastActiveRepo: string | null,
    config: Config,
    prevState: WebViewState | null
  ) {
    this.gitRepos = repos;
    this.config = config;
    this.maxCommits = config.initialLoadCommits;
    this.graph = new Graph("commitGraph", this.config);
    this.tableElem = document.getElementById("commitTable")!;
    this.reviews = new ReviewsController(
      {
        repo: () => this.currentRepo ?? null,
        localBranches: () => this.gitBranches.filter((b) => !b.startsWith("remotes/")),
        tags: () => this.gitTags,
        parentOf: (hash) => this.commits.find((c) => c.hash === hash)?.parentHashes[0] ?? null,
        tableElement: () => this.tableElem,
        branchPanelElement: () => document.getElementById("branchPanel")
      },
      () => this.renderToolbar()
    );
    // Delegated once, unlike the per-class row listeners: a re-render replaces
    // every row mid-drag, and a listener re-attached under the pointer would
    // never see the dragend that clears the highlight.
    this.registerRefDragAndDrop();
    this.findWidget = new FindWidget(this.tableElem);
    this.footerElem = document.getElementById("footer")!;
    this.repoDropdown = new Dropdown("repoSelect", true, l10n.repo, (value) => {
      if (this.gitRepos[value]?.submodule === "uninitialized") {
        // Git in an empty submodule folder walks up to its parent. Keep the
        // current selection until initialization prevents showing the wrong history.
        this.repoDropdown.setSelected(this.currentRepo);
        showConfirmationDialog(
          l10n.submodulesOpenUninitialized.replace("{0}", value),
          () => this.updateSubmodules(value),
          document.getElementById("repoSelect")
        );
        return;
      }
      this.changeRepo(value);
      sendMessage({ command: "selectRepo", repo: value });
      this.refresh(true);
    });
    this.branchPanel = new BranchPanel(
      prevState?.branchPanel,
      () => this.saveState(),
      (value, additive) => this.selectBranch(value, additive),
      (value, kind, source, event) => this.handleBranchPanelAction(value, kind, source, event),
      () => this.showAddRemoteDialog()
    );
    this.scrollShadowElem = <HTMLInputElement>document.getElementById("scrollShadow")!;
    this.filesPanelWidth = prevState?.filesPanelWidth ?? DEFAULT_FILES_PANEL_WIDTH;
    this.dockBodyCollapsed = prevState?.ncdBodyCollapsed === true;
    this.filesLayout = prevState?.filesLayout === "list" ? "list" : "tree";
    this.filesPanelHidden = prevState?.filesPanelHidden ?? true;
    this.repoInProgressBanner = new RepoInProgressBanner((type, action) => {
      const run = () => sendMessage({ command: "inProgressAction", operationType: type, action });
      if (action === "abort" && viewState.confirmAbortRepoInProgress) {
        showConfirmationDialog(
          l10n.repoInProgressAbortConfirm.replace("{0}", type),
          run,
          document.getElementById("repoInProgressBanner")
        );
      } else {
        run();
      }
    });
    this.submoduleBanner = new SubmoduleBanner(() => this.updateSubmodules());
    this.filesPanel = new FilesPanel(
      this.filesPanelWidth,
      this.filesPanelHidden,
      (width) => {
        this.filesPanelWidth = width;
        this.saveState();
      },
      (hidden) => {
        this.filesPanelHidden = hidden;
        if (hidden) {
          this.fullDiffPanel.close();
        }
        this.saveState();
      }
    );
    this.fullDiffPanel = new FullDiffPanel(prevState?.fullDiffPanel, () => this.saveState());
    this.changesCard = new ChangesCard(
      document.getElementById("filesPanelContent")!,
      {
        changeIndex: (action, change) => this.changeIndex(action, change),
        open: (change) => this.openWorkingTreeDiff(change),
        layoutChanged: (layout) => {
          this.filesLayout = layout;
          this.saveState();
        },
        cleanWorkingTree: (source) => this.openCleanWorkingTreeDialog(source)
      },
      this.filesLayout,
      (html) => this.filesPanel.setContent(html)
    );
    this.composer = new CommitComposer({
      context: () => ({
        repo: this.currentRepo,
        branch: this.gitBranchHead,
        head: this.commitHead,
        changes: this.workingTree
      }),
      paint: (html) => this.filesPanel.setFooter(html)
    });
    this.registerDockListeners();
    this.registerGraphNodeHint();
    // The file card is re-rendered with every selection, so its layout switch
    // is handled once here rather than re-bound to each new card.
    document.getElementById("filesPanel")!.addEventListener("click", (event) => {
      const button = (<Element>event.target).closest<HTMLElement>(".ncdLayoutSwitch");
      if (button === null) {
        return;
      }
      this.filesLayout = button.dataset.layout === "list" ? "list" : "tree";
      this.saveState();
      this.rerenderFiles?.();
    });
    // The branch panel owns the sidebar toggle button, including its icon and
    // active state, so the toolbar only holds the buttons on the right.
    this.toolbar = new Toolbar();
    this.renderToolbar();
    const filterElem = <HTMLInputElement | null>document.getElementById("commitFilter");
    if (filterElem !== null) {
      filterElem.addEventListener("input", () => this.applyCommitFilter(filterElem.value));
      filterElem.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          this.applyCommitFilter("");
          filterElem.value = "";
        }
      });
    }
    this.observeWindowSizeChanges();
    this.observeWebviewStyleChanges();
    this.observeWebviewScroll();
    this.observeTopBarHeight();

    this.renderShowLoading();
    if (prevState) {
      this.setSelectedBranches(
        Array.isArray(prevState.currentBranches) && prevState.currentBranches.length > 0
          ? prevState.currentBranches
          : prevState.currentBranch !== null
            ? [prevState.currentBranch]
            : []
      );
      this.showRemoteBranches = prevState.showRemoteBranches;
      if (typeof this.gitRepos[prevState.currentRepo] !== "undefined") {
        this.currentRepo = prevState.currentRepo;
        this.maxCommits = prevState.maxCommits;
        this.avatars = prevState.avatars;
        this.loadBranches(prevState.gitBranches, prevState.gitBranchHead, true, true);
        this.loadCommits(
          prevState.commits,
          prevState.commitHead,
          prevState.moreCommitsAvailable,
          true
        );
      }
    }
    this.loadRepos(this.gitRepos, lastActiveRepo);
    this.requestLoadBranchesAndCommits(false);
  }

  /* Loading Data */
  public loadRepos(repos: GG.GitRepoSet, lastActiveRepo: string | null) {
    this.gitRepos = repos;
    this.saveState();

    let repoPaths = Object.keys(repos),
      changedRepo = false;
    if (repoPaths.length === 0) {
      // Nothing is open, so there is nothing to select or load. Falling
      // through would "change" to `repoPaths[0]` -- undefined -- and refresh,
      // whose branch load answers `isRepo: false`, which asks for the
      // repository list again: with an empty list that is a loop, and it ran
      // about twenty times a second behind the chooser for as long as it was
      // on screen.
      this.repoDropdown.setOptions([], this.currentRepo);
      return;
    }
    if (typeof repos[this.currentRepo] === "undefined") {
      this.changeRepo(
        lastActiveRepo !== null && typeof repos[lastActiveRepo] !== "undefined"
          ? lastActiveRepo
          : repoPaths[0]
      );
      changedRepo = true;
    } else if (
      lastActiveRepo !== null &&
      lastActiveRepo !== this.currentRepo &&
      typeof repos[lastActiveRepo] !== "undefined"
    ) {
      // The host asks for a different repository than the one on screen, which
      // happens when one is opened outside the view. Adding it to the set is
      // not enough: without this the view keeps showing the previous one.
      this.changeRepo(lastActiveRepo);
      changedRepo = true;
    }

    const options = repoDropdownOptions(repos);
    this.repoDropdown.setOptions(options, this.currentRepo);

    if (changedRepo) {
      this.refresh(true);
    }
  }

  public loadBranches(
    branchOptions: string[],
    branchHead: string | null,
    hard: boolean,
    isRepo: boolean,
    remoteInfo: BranchPanelRemoteInfo = NO_REMOTE_INFO,
    tags: readonly string[] = [],
    aheadBehind: { ahead: number; behind: number } | null = null
  ) {
    if (!isRepo) {
      this.triggerLoadBranchesCallback(false, isRepo);
      return;
    }
    this.aheadBehind = aheadBehind;
    this.renderToolbar();
    // Tracking and remote data arrive with the branches but are not part of
    // what decides whether the list itself changed.
    this.remoteInfo = remoteInfo;
    this.branchPanel.setRemoteInfo(remoteInfo);
    // Tags are part of what the panel shows, so a tag created since the last
    // read is a change even when every branch is identical. Leaving them out
    // meant a new tag never reached the sidebar until a hard refresh.
    if (
      !hard &&
      arraysEqual(this.gitBranches, branchOptions, (a, b) => a === b) &&
      arraysEqual(this.gitTags, [...tags], (a, b) => a === b) &&
      this.gitBranchHead === branchHead
    ) {
      this.triggerLoadBranchesCallback(false, isRepo);
      return;
    }

    this.gitBranches = branchOptions;
    this.gitTags = [...tags];
    this.gitBranchHead = branchHead;
    const stillPresent = this.currentBranches.filter(
      (branch) => branch === "" || this.gitBranches.indexOf(branch) > -1
    );
    this.setSelectedBranches(
      stillPresent.length > 0
        ? stillPresent
        : [
            this.config.showCurrentBranchByDefault && this.gitBranchHead !== null
              ? this.gitBranchHead
              : ""
          ]
    );
    this.saveState();

    let options = [{ name: l10n.showAll, value: "" }];
    for (let i = 0; i < this.gitBranches.length; i++) {
      options.push({
        name:
          this.gitBranches[i].indexOf("remotes/") === 0
            ? this.gitBranches[i].substring(8)
            : this.gitBranches[i],
        value: this.gitBranches[i]
      });
    }
    // Tags are prefixed so the panel can tell them from branches without a
    // second list; the prefix never reaches the name the user reads.
    for (const tag of tags) {
      options.push({ name: tag, value: `${TAG_PREFIX}${tag}` });
    }
    this.branchPanel.setOptions(options, this.currentBranches);
    this.branchPanel.setHead(this.gitBranchHead, this.commitHead);
    this.renderToolbar();

    void this.reviews.refresh();
    this.triggerLoadBranchesCallback(true, isRepo);
  }
  private triggerLoadBranchesCallback(changes: boolean, isRepo: boolean) {
    if (this.loadBranchesCallback !== null) {
      this.loadBranchesCallback(changes, isRepo);
      this.loadBranchesCallback = null;
    }
  }

  /**
   * Closes whatever Escape should close next: the selection.
   *
   * The docked panels are deliberately not in this chain any more: a panel the
   * user opened should not vanish on a keystroke aimed at something else. Each
   * carries its own close control instead -- the files panel a toolbar toggle
   * and a close button, the diff panel the close button in its header.
   */
  public dismissTopLayer() {
    if (this.fullDiffPanel.isOpen()) {
      this.fullDiffPanel.close();
      return;
    }
    if (!this.filesPanel.isHidden()) {
      this.filesPanel.hide();
      return;
    }
    this.clearSelection();
  }

  /** Drops the selection, returning the panel to the open commit's own files. */
  public clearSelection() {
    if (this.selection.size() === 0 && !this.workingTreeOpen) {
      return;
    }
    this.selection.clear();
    this.comparison = null;
    this.previewHash = null;
    this.workingTreeOpen = false;
    this.fullDiffPanel.close();
    this.renderSelection();
    // The panel's visibility belongs to its toolbar toggle, not to the
    // selection: clearing the selection empties it rather than closing it.
    this.filesPanel.clear();
  }

  /**
   * Paints the selection onto the table and, once exactly two commits are
   * picked, asks for what changed between them.
   */
  private renderSelection() {
    for (const row of Array.from(document.querySelectorAll<HTMLElement>("tr.commit"))) {
      row.classList.toggle("selected", this.selection.has(row.dataset.hash ?? ""));
    }
    // Not a commit, so it carries no hash the selection set could match: its
    // own open/closed state is what "selected" means for this row.
    document
      .querySelector<HTMLElement>(".unsavedChanges")
      ?.classList.toggle("selected", this.workingTreeOpen);
    const hashes = this.commits.map((commit) => commit.hash);
    let comparison = this.selection.getComparison(hashes);
    if (comparison === null) {
      this.comparisonSwapped = false;
    } else if (this.comparisonSwapped) {
      comparison = { from: comparison.to, to: comparison.from };
    }
    this.comparison = comparison;
    if (this.selection.size() > 2) {
      this.renderManyDock();
    }
    if (comparison === null) {
      return;
    }
    this.renderPairDock(null);
    this.filesPanel.setContentLoading();
    sendMessage({
      command: "commitComparison",
      repo: this.currentRepo!,
      fromHash: comparison.from,
      toHash: comparison.to
    });
  }

  /** Renders the file list for the two selected commits. */
  public renderComparison(fileChanges: GitFileChange[], error: string | null) {
    if (this.comparison === null) {
      return;
    }
    if (error !== null) {
      this.filesPanel.setContent(`<div class="filesPanelPlaceholder">${escapeHtml(error)}</div>`);
      return;
    }
    const fileTree = generateGitFileTree(fileChanges);
    const { from, to } = this.comparison;
    this.rerenderFiles = () => {
      this.filesPanel.setContent(renderCommitFilesCard(fileTree, fileChanges, this.filesLayout));
      this.registerFileTreeListeners(fileTree, from, to);
    };
    this.rerenderFiles();
    this.renderPairDock(fileChanges);
  }

  /* Details area */

  /** One commit's area: what a details reply and its table row say about it. */
  private dockCommitFor(details: GitCommitDetails): DockCommit {
    const index = this.commitLookup[details.hash];
    const avatar = this.avatars[details.email];
    return {
      details,
      node: index === undefined ? undefined : this.commits[index],
      avatar: typeof avatar === "string" ? avatar : null,
      locale: viewState.locale
    };
  }

  /** The two-commit area, older on the left; counts arrive with the comparison. */
  private renderPairDock(fileChanges: GitFileChange[] | null) {
    if (this.comparison === null) {
      return;
    }
    const older = this.commits[this.commitLookup[this.comparison.from]];
    const newer = this.commits[this.commitLookup[this.comparison.to]];
    if (older === undefined || newer === undefined) {
      return;
    }
    const parentsOf = (hash: string) => this.commits[this.commitLookup[hash]]?.parentHashes;
    const forward = relatePair(older.hash, newer.hash, parentsOf);
    const relation = forward.linear ? forward : relatePair(newer.hash, older.hash, parentsOf);
    this.filesPanel.setFooter(renderPairDock(older, newer, relation, fileChanges, viewState.locale));
  }

  /** The many-commits summary, newest first, and whether they sit next to each other. */
  private renderManyDock() {
    const indexes = this.selection
      .getSelected()
      .map((hash) => this.commitLookup[hash])
      .filter((index): index is number => index !== undefined)
      .sort((a, b) => a - b);
    const contiguous = indexes.every((index, i) => i === 0 || index === indexes[i - 1] + 1);
    this.filesPanel.setFooter(
      renderManyDock(
        indexes.map((index) => this.commits[index]),
        contiguous,
        viewState.locale
      )
    );
  }

  /**
   * The hint beside a commit's circle in the graph: what the commit is and
   * what a click does. It appears after a short pause, so sweeping the pointer
   * across the graph does not flash a hint for every circle passed.
   */
  private registerGraphNodeHint() {
    const hint = document.createElement("div");
    hint.id = "graphNodeHint";
    hint.setAttribute("role", "tooltip");
    document.body.appendChild(hint);
    let timer: number | undefined;
    const hide = () => {
      window.clearTimeout(timer);
      hint.classList.remove("visible");
    };
    document.addEventListener("mouseover", (e) => {
      const node = (<Element>e.target).closest?.<SVGElement>("#commitGraph circle[data-id]");
      if (!node) {
        return;
      }
      const commit = this.commits[parseInt(node.dataset.id!, 10)];
      if (commit === undefined) {
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const uncommitted = commit.hash === UNCOMMITTED;
        const title = commit.message.split(/\r?\n/)[0];
        hint.innerHTML =
          `<div class="graphNodeHintTitle">${escapeHtml(title)}</div>` +
          (uncommitted
            ? ""
            : `<div class="graphNodeHintMeta">${escapeHtml(commit.author)} &middot; ` +
              `<code>${escapeHtml(abbrevCommit(commit.hash))}</code> &middot; ` +
              `${escapeHtml(formatRelativeDate(commit.date, viewState.locale))}</div>`) +
          `<div class="graphNodeHintAction">${escapeHtml(
            uncommitted ? l10n.graphNodeOpenChanges : l10n.ncdNodeHint
          )}</div>`;
        const rect = node.getBoundingClientRect();
        const top = Math.min(
          Math.max(rect.top + rect.height / 2, 30),
          window.innerHeight - 30
        );
        hint.style.left = `${rect.right + 10}px`;
        hint.style.top = `${top}px`;
        hint.classList.add("visible");
      }, 250);
    });
    document.addEventListener("mouseout", (e) => {
      if ((<Element>e.target).closest?.("#commitGraph circle[data-id]")) {
        hide();
      }
    });
    // A scroll moves the circle out from under the hint, and a click opens
    // what the hint promised.
    document.addEventListener("scroll", hide, true);
    document.addEventListener("mousedown", hide);
  }

  /**
   * Routes every button in the details area and its window, which are
   * re-rendered on each selection, through one listener on the document.
   */
  private registerDockListeners() {
    document.addEventListener("click", (e) => {
      const target = <Element>e.target;
      const node = target.closest?.("#commitGraph circle[data-id]");
      if (node instanceof SVGElement) {
        e.stopPropagation();
        this.openFromGraphNode(parseInt(node.dataset.id!));
        return;
      }
      if (target.id === "ncdOverlay") {
        closeOverlay();
        return;
      }
      const button = target.closest?.<HTMLElement>("[data-ncd-action]");
      if (button === null || button === undefined) {
        return;
      }
      const hash = button.dataset.hash ?? "";
      switch (button.dataset.ncdAction) {
        case "copyHash":
          sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash });
          break;
        case "copy":
          sendMessage({
            command: "copyToClipboard",
            type: button.dataset.copyType ?? "Text",
            data: button.dataset.copy ?? ""
          });
          break;
        case "openModal":
          this.openCommitModal();
          break;
        case "closeModal":
          closeOverlay();
          break;
        case "copyText":
          if (this.dockCommit !== null) {
            sendMessage({
              command: "copyToClipboard",
              type: "Commit Details",
              data: commitDetailsText(this.dockCommit.details, this.dockCommit.node)
            });
          }
          break;
        case "goto":
          if (button.closest("#ncdOverlay") !== null) {
            this.modalPendingHash = hash;
            if (this.dockCommit !== null && this.dockCommit.details.hash === hash) {
              this.openCommitModal();
            }
          } else {
            closeOverlay();
          }
          this.selectOnly(hash);
          break;
        case "toggleBody": {
          this.dockBodyCollapsed = !this.dockBodyCollapsed;
          this.saveState();
          const dock = button.closest(".ncdDock");
          const body = dock?.querySelector<HTMLElement>(".ncdBody");
          if (this.dockBodyCollapsed && body) {
            // Shrink first, then let the class hide it.
            void animateClose([body]).then(() => dock?.classList.add("bodyCollapsed"));
          } else {
            dock?.classList.toggle("bodyCollapsed", this.dockBodyCollapsed);
            if (body) {
              animateOpen([body]);
            }
          }
          button.title = this.dockBodyCollapsed ? l10n.ncdShowBody : l10n.ncdHideBody;
          button.setAttribute("aria-label", button.title);
          break;
        }
        case "swap":
          this.comparisonSwapped = !this.comparisonSwapped;
          this.renderSelection();
          break;
        case "copyRange":
          if (this.comparison !== null) {
            sendMessage({
              command: "copyToClipboard",
              type: "Commit Range",
              data: `${this.comparison.from}..${this.comparison.to}`
            });
          }
          break;
        case "copyList":
          sendMessage({
            command: "copyToClipboard",
            type: "Commit List",
            data: Array.from(button.closest(".ncdDock")!.querySelectorAll<HTMLElement>(".ncdList li"))
              .map((li) => {
                const commit = this.commits[this.commitLookup[li.dataset.hash!]];
                return `${abbrevCommit(commit.hash)} ${commit.message.split("\n")[0]}`;
              })
              .join("\n")
          });
          break;
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.getElementById("ncdOverlay") !== null) {
        e.stopPropagation();
        closeOverlay();
      } else if (
        (e.key === "ArrowUp" || e.key === "ArrowDown") &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        if (this.moveGraphSelection(e.key === "ArrowUp" ? -1 : 1, e.target as HTMLElement | null)) {
          e.preventDefault();
        }
      } else if (
        (e.key === "ArrowLeft" || e.key === "ArrowRight") &&
        !e.altKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.shiftKey
      ) {
        const direction = e.key === "ArrowLeft" ? "parent" : "child";
        if (this.moveAlongHistory(direction, e.target as HTMLElement | null)) {
          e.preventDefault();
        }
      }
    });
  }

  /** Makes one commit the whole selection and shows it, as a plain row click would. */
  private selectOnly(hash: string) {
    const hashes = this.commits.map((commit) => commit.hash);
    const index = hashes.indexOf(hash);
    if (index < 0) {
      return;
    }
    this.selection.apply("replace", index, hashes);
    this.workingTreeOpen = false;
    this.renderSelection();
    this.previewCommitFiles(hash);
    document
      .querySelector<HTMLElement>(`tr.commit[data-hash="${hash}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }

  /**
   * Steps the graph selection one visible row up or down when focus is not inside
   * an input, menu, dialog, or overlay. Returns true when a row handled the key.
   */
  private moveGraphSelection(delta: -1 | 1, target: HTMLElement | null): boolean {
    if (!this.graphTakesKeys(target)) {
      return false;
    }
    const rows = Array.from(
      this.tableElem.querySelectorAll<HTMLElement>(
        "tr.unsavedChanges:not(.filterHidden), tr.commit:not(.filterHidden)"
      )
    );
    const keys = rows.map((row) =>
      row.classList.contains("unsavedChanges") ? UNCOMMITTED : (row.dataset.hash ?? "")
    );
    const hashes = this.commits.map((commit) => commit.hash);
    const activeKey = this.workingTreeOpen
      ? UNCOMMITTED
      : (this.selection.getAnchorHash(hashes) ?? this.selection.getSelected()[0] ?? null);
    const next = stepVisibleRow(keys, activeKey, delta);
    if (next === null) {
      return false;
    }
    if (next === UNCOMMITTED) {
      this.openWorkingTree();
      document
        .querySelector<HTMLElement>("tr.unsavedChanges")
        ?.scrollIntoView({ block: "nearest" });
    } else {
      this.selectOnly(next);
    }
    return true;
  }

  /**
   * Whether a graph key should move the selection: not while focus is in an
   * input, or while a menu, dialog, or overlay is open.
   */
  private graphTakesKeys(target: HTMLElement | null): boolean {
    if (

      target !== null &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable)
    ) {
      return false;
    }
    if (
      document.getElementById("ncdOverlay") !== null ||
      document.querySelector("#dialog.active, #contextMenu.active, .dropdown.dropdownOpen") !== null ||
      document.querySelector("#standaloneRepoOverlay:not([hidden]), #standaloneCredentialOverlay:not([hidden]), #standaloneSettingsDialog[open]") !== null
    ) {
      return false;
    }
    return true;
  }

  /**
   * Steps the selection along history rather than down the rows: Left to the
   * first parent, Right to a child, preferring the checked-out branch's line.
   * The uncommitted row counts as the child of the checked-out commit.
   * Returns true when the key moved the selection.
   */
  private moveAlongHistory(direction: "parent" | "child", target: HTMLElement | null): boolean {
    if (!this.graphTakesKeys(target)) {
      return false;
    }
    const hashes = this.commits.map((commit) => commit.hash);
    const active = this.workingTreeOpen
      ? UNCOMMITTED
      : (this.selection.getAnchorHash(hashes) ?? this.selection.getSelected()[0] ?? null);
    if (active === null) {
      return false;
    }
    if (active === UNCOMMITTED) {
      if (direction === "child" || this.commitHead === null) {
        return false;
      }
      this.selectOnly(this.commitHead);
      return true;
    }
    const next = stepHistory(this.commits, active, this.commitHead, direction);
    if (next !== null) {
      this.selectOnly(next);
      return true;
    }
    const uncommitted = document.querySelector<HTMLElement>("tr.unsavedChanges");
    if (direction === "child" && active === this.commitHead && uncommitted !== null) {
      this.openWorkingTree();
      uncommitted.scrollIntoView({ block: "nearest" });
      return true;
    }
    return false;
  }

  /**
   * A click on a commit's circle in the graph selects that commit and opens its
   * full details once they arrive; the uncommitted circle opens the working tree.
   */
  private openFromGraphNode(index: number) {
    const commit = this.commits[index];
    if (commit === undefined) {
      return;
    }
    if (commit.hash === UNCOMMITTED) {
      this.openWorkingTree();
      return;
    }
    this.modalPendingHash = commit.hash;
    if (this.dockCommit !== null && this.dockCommit.details.hash === commit.hash && this.selection.has(commit.hash) && this.selection.size() === 1) {
      this.openCommitModal();
      return;
    }
    this.selectOnly(commit.hash);
  }

  /** Opens the full-details window over the whole app, centred. */
  private openCommitModal() {
    this.modalPendingHash = null;
    if (this.dockCommit === null) {
      return;
    }
    showOverlay(renderCommitModal(this.dockCommit));
    document.querySelector<HTMLElement>("#ncdOverlay [data-ncd-action=closeModal]")?.focus();
  }


  public renderFullDiff(data: Parameters<FullDiffPanel["render"]>[0]) {
    this.fullDiffPanel.render(data);
  }

  /**
   * Changes which branches the graph shows.
   *
   * The table is left in place while the new commits are fetched rather than
   * replaced by a loading state: the scroll position and any open commit
   * survive, and a selection that turns out to show much the same history does
   * not flicker. An expanded commit missing from the new selection is dropped
   * by the load itself, the same way a refresh handles one that has gone.
   */
  private selectBranch(value: string, additive = false) {
    this.setSelectedBranches(nextBranchSelection(this.currentBranches, value, additive));
    this.branchPanel.setSelectedValues(this.currentBranches);
    this.maxCommits = this.config.initialLoadCommits;
    this.saveState();
    // Without a loading state there is nothing on screen to say a click was
    // ignored, so a selection made mid-load is held and run afterwards rather
    // than dropped, which would leave the previous branch showing.
    if (this.loadCommitsCallback !== null) {
      this.branchSelectionPending = true;
      return;
    }
    this.requestLoadCommits(true, () => {});
  }

  /**
   * Declares the toolbar's buttons. Rebuilt whenever repository state changes,
   * because which remote actions apply depends on the branch and its remotes.
   */
  /** Tools that can open a repository, in the order the settings list them. */
  private openInTools(): readonly GG.ToolView[] {
    return repositoryTools(viewState.tools);
  }

  /** Runs one tool on the open repository. */
  private openRepoIn(tool: GG.ToolView) {
    sendMessage({
      command: "runTool",
      repo: this.currentRepo!,
      program: tool.command,
      // {repo} is the one placeholder the page can resolve; the host resolves
      // the diff ones, which name files only it writes.
      args: tool.openArgs.map((argument) => argument.replace("{repo}", this.currentRepo ?? ""))
    });
  }

  /**
   * Declares the toolbar's buttons, from repository state and from settings.
   *
   * Public because a settings save changes the button set too: a tool
   * configured a moment ago belongs on the bar there and then, rather than
   * waiting for whatever next happens to reload branches.
   */
  public renderToolbar() {
    const remoteAvailable = this.gitBranchHead !== null && this.gitBranchHead !== "HEAD";
    const tools = this.openInTools();
    this.toolbar.setButtons([
      // Fetch, pull and push: the remote round trip in the order it is usually run.
      {
        id: "fetchBtn",
        icon: '<i class="ti ti-download"></i>',
        title: l10n.fetchFromRemotes,
        visible: true,
        onClick: () => requestRemoteOperation("fetch")
      },
      {
        id: "pullBtn",
        icon: '<i class="ti ti-arrow-down"></i>',
        title:
          (this.aheadBehind?.behind ?? 0) > 0
            ? `${l10n.pullCurrentBranch} (${this.aheadBehind!.behind} behind)`
            : l10n.pullCurrentBranch,
        visible: remoteAvailable,
        syncHighlight: (this.aheadBehind?.behind ?? 0) > 0,
        syncCount: this.aheadBehind?.behind ?? 0,
        onClick: () => requestRemoteOperation("pull")
      },
      {
        id: "pushBtn",
        icon: '<i class="ti ti-arrow-up"></i>',
        title:
          (this.aheadBehind?.ahead ?? 0) > 0
            ? `${l10n.pushCurrentBranch} (${this.aheadBehind!.ahead} ahead)`
            : l10n.pushCurrentBranch,
        visible: remoteAvailable,
        syncHighlight: (this.aheadBehind?.ahead ?? 0) > 0,
        syncCount: this.aheadBehind?.ahead ?? 0,
        onClick: () => requestRemoteOperation("push")
      },
      {
        id: "reviewsBtn",
        icon: toolbarIcons.review,
        title: l10n.reviewsTitle,
        label: this.reviews.openCount() > 0 ? String(this.reviews.openCount()) : "",
        visible: true,
        onClick: () => this.reviews.showList()
      },
      // Last, so it sits against the app menu, and labelled, because "open in"
      // is a question of which tool -- an icon alone could not say.
      {
        id: "openInBtn",
        icon: toolbarIcons.externalLink,
        title: l10n.openInTitle,
        label: tools.length > 0 ? tools[0].name : "",
        visible: tools.length > 0,
        onClick: () => {
          if (tools.length > 0) {
            this.openRepoIn(tools[0]);
          }
        },
        // The chevron is always there, even with one tool: "configure" is the
        // answer to "why is my editor not in this list", and it can only be
        // found behind the chevron.
        menuActions: () =>
          openInMenuEntries(viewState.tools).map((entry) => {
            if (entry.kind === "separator") {
              return null;
            }
            return entry.kind === "configure"
              ? {
                  title: l10n.configureTools + ELLIPSIS,
                  onClick: () => sendMessage({ command: "openExtensionSettings" })
                }
              : {
                  title: l10n.openIn.replace("{0}", escapeHtml(entry.tool.name)),
                  onClick: () => this.openRepoIn(entry.tool)
                };
          })
      }
    ]);
  }

  private openCleanWorkingTreeDialog(source: HTMLElement | null) {
    if (this.currentRepo === null) {
      return;
    }
    showCleanWorkingTreeDialog((options) => {
      sendMessage({
        command: "cleanWorkingTree",
        repo: this.currentRepo!,
        ...options
      });
    }, source);
  }

  /** The remote a plain push resolves to: the only remote, or the configured default. */
  private resolveRemote(): string | null {
    const names = Object.keys(this.remoteInfo.remotes);
    if (names.length === 1) {
      return names[0];
    }
    const configured = this.remoteInfo.defaultRemote;
    return configured !== null && names.includes(configured) ? configured : null;
  }

  /**
   * "Push" and "Push to...", shared by branch and tag menus in both the
   * sidebar and the graph. "Push" degrades to the same picker as "Push to..."
   * when no remote is configured or unambiguous, rather than guessing.
   */
  private pushMenuItems(
    kind: "branch" | "tag",
    refName: string,
    source: HTMLElement | null
  ): ContextMenuElement[] {
    const remotes = Object.keys(this.remoteInfo.remotes);
    const runningLabel = kind === "branch" ? l10n.pushingBranch : l10n.pushingTag;
    const confirmText = kind === "branch" ? l10n.dialogPushBranchConfirm : l10n.dialogPushTagConfirm;
    const send = (remote: string, force = false) => {
      if (kind === "branch") {
        sendMessage({ command: "pushBranch", repo: this.currentRepo!, remote, branchName: refName, force });
      } else {
        sendMessage({ command: "pushTag", repo: this.currentRepo!, remote, tagName: refName });
      }
      showActionRunningDialog(runningLabel);
    };
    const pick = () => {
      if (remotes.length === 0) {
        showErrorDialog(l10n.noRemotesConfigured, null, source);
        return;
      }
      const title = l10n.dialogPushToTitle.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`);
      const remoteOptions = remotes.map((name) => ({ name, value: name }));
      const defaultRemote = this.resolveRemote() ?? remotes[0];
      if (kind === "tag") {
        showSelectDialog(title, defaultRemote, remoteOptions, l10n.push, (remote) => send(remote), source);
        return;
      }
      // Only branches get rewritten history worth force pushing; the lease
      // keeps it from discarding remote commits that were never fetched.
      showFormDialog(
        title,
        [
          { type: "select" as const, name: l10n.dialogPushRemote, options: remoteOptions, default: defaultRemote },
          { type: "checkbox" as const, name: l10n.dialogPushForceWithLease, value: false }
        ],
        l10n.push,
        (values) => send(values[0], values[1] === "checked"),
        source
      );
    };
    return [
      {
        title: l10n.push + ELLIPSIS,
        onClick: () => {
          const remote = this.resolveRemote();
          if (remote === null) {
            pick();
            return;
          }
          showConfirmationDialog(
            confirmText
              .replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`)
              .replace("{1}", `<b><i>${escapeHtml(remote)}</i></b>`),
            () => send(remote),
            source
          );
        }
      },
      { title: l10n.pushTo + ELLIPSIS, onClick: pick }
    ];
  }

  private buildTagMenu(tagName: string, source: HTMLElement | null): ContextMenuElement[] {
    const menu: ContextMenuElement[] = [
      {
        title: l10n.deleteTag + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogDeleteConfirm
              .replace("{0}", l10n.labelTag)
              .replace("{1}", `<b><i>${escapeHtml(tagName)}</i></b>`),
            () => sendMessage({ command: "deleteTag", repo: this.currentRepo!, tagName }),
            source
          )
      },
      ...this.pushMenuItems("tag", tagName, source)
    ];
    menu.push(null, {
      title: l10n.copyTagName,
      onClick: () => sendMessage({ command: "copyToClipboard", type: "Tag Name", data: tagName })
    });
    return menu;
  }

  private showAddRemoteDialog() {
    showFormDialog(
      l10n.dialogAddRemoteTitle,
      [
        { type: "text", name: l10n.dialogAddRemoteName, default: "", placeholder: null },
        { type: "text", name: l10n.dialogAddRemoteUrl, default: "", placeholder: null }
      ],
      l10n.dialogAddRemoteSubmit,
      (values) =>
        sendMessage({ command: "addRemote", repo: this.currentRepo!, name: values[0], url: values[1] }),
      null
    );
  }

  private showLocalHeaderMenu(source: HTMLElement, event: MouseEvent) {
    const menu: ContextMenuElement[] = [
      {
        title: l10n.localHeaderPruneBranches,
        onClick: () => {
          if (this.currentRepo === null) {
            return;
          }
          showPruneBranchesDialog((options) => {
            sendMessage({
              command: "pruneLocalBranches",
              repo: this.currentRepo!,
              ...options
            });
          }, source);
        }
      },
      {
        title: l10n.localHeaderNewBranch,
        onClick: () => {
          if (this.currentRepo === null || this.commitHead === null) {
            return;
          }
          showRefInputDialog(
            l10n.dialogCreateBranchTitle.replace("{0}", "<b><i>HEAD</i></b>"),
            "",
            l10n.createBranch,
            (branchName) =>
              sendMessage({
                command: "createBranch",
                repo: this.currentRepo!,
                commitHash: this.commitHead!,
                branchName,
                force: false
              }),
            source
          );
        }
      },
      null,
      {
        title: l10n.localHeaderFetchAndPrune,
        onClick: () => {
          if (this.currentRepo === null) {
            return;
          }
          sendMessage({
            command: "pruneLocalBranches",
            repo: this.currentRepo,
            fetchPrune: true,
            deleteGone: false,
            deleteMerged: false,
            forceDeleteGone: false
          });
        }
      }
    ];
    if (this.branchPanel.hasLocalFolders()) {
      menu.push(
        null,
        {
          title: l10n.localHeaderExpandFolders,
          onClick: () => this.branchPanel.expandLocalFolders()
        },
        {
          title: l10n.localHeaderCollapseFolders,
          onClick: () => this.branchPanel.collapseLocalFolders()
        }
      );
    }
    showContextMenu(event, menu, source);
  }

  private showRemoteHeaderMenu(remoteName: string, source: HTMLElement, event: MouseEvent) {
    const url = this.remoteInfo.remotes[remoteName] ?? "";
    const menu: ContextMenuElement[] = [
      {
        title: l10n.renameRemote + ELLIPSIS,
        onClick: () =>
          showTextInputDialog(
            l10n.dialogRenameRemoteTitle.replace("{0}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            remoteName,
            l10n.dialogRenameRemoteSubmit,
            (newName) =>
              sendMessage({ command: "renameRemote", repo: this.currentRepo!, oldName: remoteName, newName }),
            source
          )
      },
      {
        title: l10n.changeRemoteUrl + ELLIPSIS,
        onClick: () =>
          showTextInputDialog(
            l10n.dialogChangeRemoteUrlTitle.replace("{0}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            url,
            l10n.dialogChangeRemoteUrlSubmit,
            (newUrl) =>
              sendMessage({ command: "setRemoteUrl", repo: this.currentRepo!, name: remoteName, url: newUrl }),
            source
          )
      }
    ];
    if (this.remoteInfo.defaultRemote !== remoteName) {
      menu.push({
        title: l10n.setDefaultRemote,
        onClick: () => sendMessage({ command: "setDefaultRemote", repo: this.currentRepo!, name: remoteName })
      });
    }
    menu.push(
      {
        title: l10n.removeRemote + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogDeleteConfirm
              .replace("{0}", l10n.labelRemote)
              .replace("{1}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            () => sendMessage({ command: "removeRemote", repo: this.currentRepo!, name: remoteName }),
            source
          )
      },
      null,
      {
        title: l10n.copyRemoteUrl,
        onClick: () => sendMessage({ command: "copyToClipboard", type: "Remote URL", data: url })
      }
    );
    showContextMenu(event, menu, source);
  }

  private handleBranchPanelAction(
    value: string,
    kind: "doubleClick" | "contextMenu",
    source: HTMLElement,
    event: MouseEvent
  ) {
    if (value === LOCAL_HEADER_KEY) {
      if (kind === "contextMenu") {
        this.showLocalHeaderMenu(source, event);
      }
      return;
    }
    if (value.startsWith(REMOTE_HEADER_PREFIX)) {
      if (kind === "contextMenu") {
        this.showRemoteHeaderMenu(value.slice(REMOTE_HEADER_PREFIX.length), source, event);
      }
      return;
    }
    const remote = value.startsWith("remotes/");
    const tag = value.startsWith(TAG_PREFIX);
    // The HEAD row names the checked-out branch too, so it takes the same
    // menu as that branch's own row: nothing that would delete or merge it.
    const current =
      source.classList.contains("currentBranch") ||
      source.classList.contains("branchPanelHeadRow");
    const name = remote ? value.slice("remotes/".length) : tag ? value.slice(TAG_PREFIX.length) : value;
    const checkout = () => {
      if (remote) {
        const parts = name.split("/");
        showRefInputDialog(
          l10n.dialogCreateBranchTitle.replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`),
          parts.at(-1)!,
          l10n.checkoutBranch,
          (newBranch) =>
            sendMessage({
              command: "checkoutBranch",
              repo: this.currentRepo,
              branchName: newBranch,
              remoteBranch: name
            }),
          source
        );
      } else {
        sendMessage({
          command: "checkoutBranch",
          repo: this.currentRepo,
          branchName: name,
          remoteBranch: null
        });
      }
    };
    if (kind === "doubleClick") {
      if (!current) {
        checkout();
      }
      return;
    }
    if (tag) {
      showContextMenu(event, this.buildTagMenu(name, source), source);
      return;
    }
    const menu: ContextMenuElement[] = current
      ? []
      : [{ title: l10n.checkoutBranch, onClick: checkout }];
    if (!remote) {
      menu.push({
        title: l10n.renameBranch + ELLIPSIS,
        onClick: () =>
          showRefInputDialog(
            l10n.dialogRenameBranchTitle.replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`),
            name,
            l10n.dialogRenameBranchSubmit,
            (newName) =>
              sendMessage({
                command: "renameBranch",
                repo: this.currentRepo,
                oldName: name,
                newName
              }),
            source
          )
      });
      menu.push(...this.pushMenuItems("branch", name, source));
      menu.push(...this.reviews.branchMenuItems(name));
      if (!current) {
        menu.push(
          {
            title: l10n.deleteBranch + ELLIPSIS,
            onClick: () =>
              showCheckboxDialog(
                l10n.dialogDeleteConfirm
                  .replace("{0}", l10n.labelBranch)
                  .replace("{1}", `<b><i>${escapeHtml(name)}</i></b>`),
                l10n.dialogDeleteForceDelete,
                false,
                l10n.deleteBranch,
                (forceDelete) =>
                  sendMessage({
                    command: "deleteBranch",
                    repo: this.currentRepo,
                    branchName: name,
                    forceDelete
                  }),
                source
              )
          },
          {
            title: l10n.merge + ELLIPSIS,
            onClick: () =>
              showCheckboxDialog(
                l10n.dialogMergeConfirm
                  .replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`)
                  .replace("{1}", l10n.labelCurrentBranch),
                l10n.dialogMergeNoFastForward,
                true,
                l10n.dialogYesMerge,
                (createNewCommit) =>
                  sendMessage({
                    command: "mergeBranch",
                    repo: this.currentRepo,
                    branchName: name,
                    createNewCommit
                  }),
                source
              )
          }
        );
      }
    } else {
      // A remote-tracking ref's name is "<remote>/<branch>"; the remote name
      // never contains a slash, so only the first one splits it.
      const slash = name.indexOf("/");
      const remoteName = name.slice(0, slash);
      const remoteBranchOnly = name.slice(slash + 1);
      menu.push(
        {
          title: l10n.merge + ELLIPSIS,
          onClick: () =>
            showCheckboxDialog(
              l10n.dialogMergeConfirm
                .replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`)
                .replace("{1}", l10n.labelCurrentBranch),
              l10n.dialogMergeNoFastForward,
              true,
              l10n.dialogYesMerge,
              (createNewCommit) =>
                sendMessage({
                  command: "mergeBranch",
                  repo: this.currentRepo,
                  branchName: name,
                  createNewCommit
                }),
              source
            )
        },
        {
          title: l10n.pullIntoCurrentBranch + ELLIPSIS,
          onClick: () =>
            showConfirmationDialog(
              l10n.dialogPullBranchConfirm
                .replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`)
                .replace("{1}", l10n.labelCurrentBranch),
              () =>
                sendMessage({
                  command: "pullBranch",
                  repo: this.currentRepo,
                  remote: remoteName,
                  branchName: remoteBranchOnly
                }),
              source
            )
        },
        {
          title: l10n.deleteRemoteBranch + ELLIPSIS,
          onClick: () =>
            showConfirmationDialog(
              l10n.dialogDeleteConfirm
                .replace("{0}", l10n.labelBranch)
                .replace("{1}", `<b><i>${escapeHtml(name)}</i></b>`),
              () =>
                sendMessage({
                  command: "deleteRemoteBranch",
                  repo: this.currentRepo,
                  remote: remoteName,
                  branchName: remoteBranchOnly
                }),
              source
            )
        }
      );
    }
    menu.push(null, {
      title: l10n.copyBranchName,
      onClick: () => sendMessage({ command: "copyToClipboard", type: "Branch Name", data: name })
    });
    showContextMenu(event, menu, source);
  }

  public loadCommits(
    commits: GitCommitNode[],
    commitHead: string | null,
    moreAvailable: boolean,
    hard: boolean
  ) {
    if (
      !hard &&
      this.moreCommitsAvailable === moreAvailable &&
      this.commitHead === commitHead &&
      arraysEqual(
        this.commits,
        commits,
        (a, b) =>
          a.hash === b.hash &&
          arraysEqual(a.refs, b.refs, (ra, rb) => ra.name === rb.name && ra.type === rb.type) &&
          arraysEqual(a.parentHashes, b.parentHashes, (pa, pb) => pa === pb)
      )
    ) {
      if (this.commits.length > 0 && this.commits[0].hash === UNCOMMITTED) {
        this.commits[0] = commits[0];
        this.saveState();
        this.renderUncommitedChanges();
      }
      this.triggerLoadCommitsCallback(false);
      return;
    }

    this.moreCommitsAvailable = moreAvailable;
    this.commits = commits;
    this.commitHead = commitHead;
    // Branches and commits arrive independently, so the panel is told again
    // once the revision HEAD resolves to is known.
    this.branchPanel.setHead(this.gitBranchHead, this.commitHead);
    if (this.commits.length > 0 && this.commits[0].hash === UNCOMMITTED) {
      const match = this.commits[0].message.match(/\((\d+)\)$/);
      const count = match ? match[1] : "?";
      this.commits[0].message = l10n.uncommittedChanges.replace("{0}", count);
    }
    this.commitLookup = {};
    this.saveState();

    let i: number,
      avatarsNeeded: { [email: string]: string[] } = {};
    for (i = 0; i < this.commits.length; i++) {
      this.commitLookup[this.commits[i].hash] = i;
      if (
        this.config.fetchAvatars &&
        this.config.avatarMode !== "Disabled" &&
        typeof this.avatars[this.commits[i].email] !== "string" &&
        this.commits[i].email !== ""
      ) {
        if (typeof avatarsNeeded[this.commits[i].email] === "undefined") {
          avatarsNeeded[this.commits[i].email] = [this.commits[i].hash];
        } else {
          avatarsNeeded[this.commits[i].email].push(this.commits[i].hash);
        }
      }
    }

    this.graph.loadCommits(this.commits, this.commitHead, this.commitLookup);

    this.render();

    this.triggerLoadCommitsCallback(true);
    this.fetchAvatars(avatarsNeeded);
  }
  private triggerLoadCommitsCallback(changes: boolean) {
    if (this.loadCommitsCallback !== null) {
      this.loadCommitsCallback(changes);
      this.loadCommitsCallback = null;
    }
    // A branch chosen while that load was running is honoured now, so the graph
    // ends on the selection the user actually made last.
    if (this.branchSelectionPending) {
      this.branchSelectionPending = false;
      this.requestLoadCommits(true, () => {});
    }
  }

  public loadAvatar(email: string, image: string) {
    this.avatars[email] = image;
    this.saveState();
    let avatarsElems = <HTMLCollectionOf<HTMLElement>>document.getElementsByClassName("avatar"),
      escapedEmail = escapeHtml(email);
    for (let i = 0; i < avatarsElems.length; i++) {
      if (avatarsElems[i].dataset.email === escapedEmail) {
        avatarsElems[i].classList.remove("empty");
        delete avatarsElems[i].dataset.procedural;
        avatarsElems[i].innerHTML = '<img class="avatarImg" src="' + image + '">';
      }
    }
  }

  /* Refresh */
  /**
   * Hides commit rows that do not match the filter text, matching on message,
   * author, email, or a hash prefix. Nothing is reloaded: the rows stay in the
   * table, so clearing the filter restores the view immediately.
   *
   * The graph is rebuilt over the rows that remain, because it is drawn against
   * row offsets and would otherwise sit against the wrong ones. Commits that
   * survive keep their lanes and reconnect to their nearest visible ancestor,
   * dashed where the filter removed the history in between.
   */
  /** Whether a commit survives the active filter, matched as the box describes. */
  private matchesCommitFilter(commit: GitCommitNode): boolean {
    const lower = this.commitFilterText.toLowerCase();
    return (
      commit.message.toLowerCase().includes(lower) ||
      commit.hash.toLowerCase().startsWith(lower) ||
      commit.author.toLowerCase().includes(lower) ||
      commit.email.toLowerCase().includes(lower)
    );
  }

  public applyCommitFilter(text: string) {
    this.commitFilterText = text;
    const active = text !== "";
    document.body.classList.toggle("commitFilterActive", active);

    // The uncommitted-changes row carries no commit metadata, so it cannot
    // match a filter; hide it too rather than leave it as a false result.
    const uncommittedRow = document.querySelector<HTMLElement>(".unsavedChanges");
    uncommittedRow?.classList.toggle("filterHidden", active);

    const rows = <HTMLCollectionOf<HTMLElement>>document.getElementsByClassName("commit");
    if (!active) {
      for (let i = 0; i < rows.length; i++) {
        rows[i].classList.remove("filterHidden");
      }
      this.graph.loadCommits(this.commits, this.commitHead, this.commitLookup);
      this.renderGraph();
      this.findWidget.refresh();
      return;
    }

    const matches = (commit: GitCommitNode): boolean => this.matchesCommitFilter(commit);

    for (let i = 0; i < rows.length; i++) {
      const commit = this.commits[parseInt(rows[i].dataset.id ?? "", 10)];
      if (commit === undefined) {
        continue;
      }
      rows[i].classList.toggle("filterHidden", !matches(commit));
    }

    const filtered = filterGraph(this.commits, matches);
    this.graph.loadCommits(
      filtered.commits,
      this.commitHead,
      filtered.lookup,
      filtered.bridged
    );
    this.renderGraph();
    this.findWidget.refresh();
  }

  public renderSubmodules(repo: string, submodules: readonly SubmoduleView[]) {
    this.submoduleBanner.render(repo, submodules);
  }

  /** Runs `submodule update --init --recursive`, from the banner or from the
   *  prompt an uninitialized row raises when it is opened. */
  public updateSubmodules(repo?: string) {
    this.submoduleBanner.setUpdating(true);
    sendMessage({ command: "submoduleUpdate", repo });
  }

  /** Ends the banner's running state, whichever way the update went. */
  public afterSubmoduleUpdate(status: string | null) {
    this.submoduleBanner.setUpdating(false);
    if (status !== null) {
      showErrorDialog(l10n.submodulesUpdateFailed, status, null);
      return;
    }
    // The tree the graph reads is the parent's, and a submodule checkout moves
    // the gitlinks in it, so this is a reread rather than a repaint.
    this.refresh(false);
  }

  public renderRepoInProgress(state: RepoInProgressState | null) {
    this.repoInProgressBanner.render(state);
  }

  /**
   * Applies changed settings without reopening the view. `this.graph` reads
   * the same `config` object by reference (constructor), so mutating its
   * properties in place reaches both without reconstructing either.
   */
  public updateConfig(config: Partial<Config>) {
    Object.assign(this.config, config);
  }

  /**
   * Re-reads the working tree when its panel is the one on screen. Kept apart
   * from `refresh`, which the staging actions already pair with their own read.
   */
  public refreshWorkingTreeIfOpen() {
    if (this.workingTreeOpen && this.currentRepo !== null) {
      sendMessage({ command: "workingTreeChanges", repo: this.currentRepo });
    }
  }

  public refresh(hard: boolean) {
    // A load already in flight will deliver the same fresh data, and the
    // request below would be refused. Painting the loading state for a request
    // that never runs is what leaves the graph reading "Loading" forever --
    // reachable now that the file watcher issues refreshes of its own.
    if (this.loadBranchesCallback !== null) {
      return;
    }
    if (hard) {
      this.renderShowLoading();
    }
    this.requestLoadBranchesAndCommits(hard);
  }

  /* Requests */
  private requestLoadBranches(
    hard: boolean,
    loadedCallback: (changes: boolean, isRepo: boolean) => void
  ) {
    if (this.loadBranchesCallback !== null) {
      return;
    }
    this.loadBranchesCallback = loadedCallback;
    sendMessage({ command: "selectRepo", repo: this.currentRepo });
    sendMessage({
      command: "loadBranches",
      showRemoteBranches: this.showRemoteBranches,
      hard: hard
    });
  }
  /**
   * Moves the view to another repository.
   *
   * Selections describe the repository they came from, so they are cleared
   * here. Carrying a branch over would ask the new repository to log a ref it
   * does not have, which returns nothing and leaves the graph empty.
   */
  private changeRepo(path: string) {
    this.currentRepo = path;
    this.maxCommits = this.config.initialLoadCommits;
    this.setSelectedBranches([]);
    this.gitBranches = [];
    this.gitBranchHead = null;
    this.saveState();
  }

  /** Keeps the multi-branch list and its single-branch view in step. */
  private setSelectedBranches(branches: readonly string[]) {
    this.currentBranches = [...branches];
    this.currentBranch = this.currentBranches.length > 0 ? this.currentBranches[0] : null;
  }

  private requestLoadCommits(hard: boolean, loadedCallback: (changes: boolean) => void) {
    if (this.loadCommitsCallback !== null) {
      return;
    }
    this.loadCommitsCallback = loadedCallback;
    sendMessage({
      command: "loadCommits",
      repo: this.currentRepo!,
      branchName: this.currentBranch !== null ? this.currentBranch : "",
      branches: this.currentBranches,
      maxCommits: this.maxCommits,
      showRemoteBranches: this.showRemoteBranches,
      hard: hard
    });
  }
  private requestLoadBranchesAndCommits(hard: boolean) {
    // Asked for on every refresh: the state changes outside the panel, when
    // the user runs a rebase or merge from a terminal.
    sendMessage({ command: "repoInProgress" });
    // Asked for on the same schedule and for the same reason: a submodule is
    // added, or its pointer moved by a branch switch, outside this panel.
    sendMessage({ command: "submoduleStatus" });
    this.requestLoadBranches(hard, (branchChanges: boolean, isRepo: boolean) => {
      if (isRepo) {
        this.requestLoadCommits(hard, (commitChanges: boolean) => {
          if (!hard && (branchChanges || commitChanges)) {
            hideDialogAndContextMenu();
          }
        });
      } else {
        sendMessage({ command: "loadRepos", check: true });
      }
    });
  }
  private fetchAvatars(avatars: { [email: string]: string[] }) {
    let emails = Object.keys(avatars);
    for (let i = 0; i < emails.length; i++) {
      sendMessage({
        command: "fetchAvatar",
        repo: this.currentRepo!,
        email: emails[i],
        commits: avatars[emails[i]]
      });
    }
  }

  /* State */
  private saveState() {
    vscode.setState({
      gitRepos: this.gitRepos,
      gitBranches: this.gitBranches,
      gitBranchHead: this.gitBranchHead,
      commits: this.commits,
      commitHead: this.commitHead,
      avatars: this.avatars,
      currentBranch: this.currentBranch,
      currentBranches: this.currentBranches,
      currentRepo: this.currentRepo,
      moreCommitsAvailable: this.moreCommitsAvailable,
      maxCommits: this.maxCommits,
      showRemoteBranches: this.showRemoteBranches,
      filesPanelWidth: this.filesPanelWidth,
      ncdBodyCollapsed: this.dockBodyCollapsed,
      filesLayout: this.filesLayout,
      filesPanelHidden: this.filesPanelHidden,
      branchPanel: this.branchPanel.getState(),
      fullDiffPanel: this.fullDiffPanel.getState()
    });
  }

  /* Renderers */
  private render() {
    this.renderTable();
    this.renderGraph();
  }
  /** Rows the graph is drawn against: every commit, or the filtered subset. */
  private graphRowCount(): number {
    return this.commitFilterText === ""
      ? this.commits.length
      : this.commits.filter((commit) => this.matchesCommitFilter(commit)).length;
  }
  /**
   * The real row pitch and the centre of the first row, read off the table.
   *
   * Only rows the graph actually draws a node for count: a row a filter hides
   * is out of the flow, and the details panel of an expanded commit is not a
   * commit. Two adjacent drawn rows are enough, because the rows are uniform --
   * a ref label is held to its row's line box so it cannot make one taller.
   *
   * Returns null when there is nothing to measure, leaving the caller to fall
   * back on the computed grid.
   */
  private measureRowGrid(): { pitch: number; firstCentre: number } | null {
    const rows = this.tableElem.querySelectorAll<HTMLElement>(
      "tr.commit:not(.filterHidden), tr.unsavedChanges:not(.filterHidden)"
    );
    if (rows.length === 0) {
      return null;
    }
    const tableTop = this.tableElem.getBoundingClientRect().top;
    const first = rows[0].getBoundingClientRect();
    const firstCentre = first.top - tableTop + first.height / 2;
    if (rows.length === 1) {
      return { pitch: first.height, firstCentre };
    }
    const tops: number[] = [];
    for (let i = 0; i < rows.length; i++) {
      tops.push(rows[i].getBoundingClientRect().top);
    }
    const pitch = computeRowPitch(tops);
    // A collapsed or mid-animation table can report zero; the computed grid is
    // a better guess than a pitch of nothing.
    return pitch !== null ? { pitch, firstCentre } : null;
  }

  private renderGraph() {
    let colHeadersElem = document.getElementById("tableColHeaders");
    if (colHeadersElem === null) {
      return;
    }
    const headerHeight = colHeadersElem.clientHeight + 1;
    // Measured from the rows themselves rather than derived from the table's
    // height. Dividing a total by a row count is only right when every input is
    // exact -- the header's height, the density's line box, the rows a filter
    // hides, anything else the table holds -- and any error there is multiplied
    // by the row index, so nodes drift further off centre the further down they
    // are. Two adjacent rows give the true pitch, whatever the density.
    const measured = this.measureRowGrid();
    if (measured !== null) {
      this.config.grid.y = measured.pitch;
      this.config.grid.offsetY = measured.firstCentre;
    } else {
      const drawnRows = this.graphRowCount();
      this.config.grid.y =
        drawnRows > 0
          ? (this.tableElem.children[0].clientHeight - headerHeight) / drawnRows
          : this.config.grid.y;
      this.config.grid.offsetY = headerHeight + this.config.grid.y / 2;
    }
    this.graph.render();
  }
  private isColumnVisible(column: "Diff" | "Committed" | "ID"): boolean {
    return viewState.columnVisibility[column] !== false;
  }

  private toggleColumnVisibility(column: "Diff" | "Committed" | "ID") {
    const next = {
      Diff: this.isColumnVisible("Diff"),
      Committed: this.isColumnVisible("Committed"),
      ID: this.isColumnVisible("ID")
    };
    next[column] = !next[column];
    viewState.columnVisibility = next;
    try {
      localStorage.setItem("commits.columnVisibility", JSON.stringify(next));
    } catch {
      // Ignore storage failures.
    }
    this.render();
  }

  private renderTable() {
    const showDiff = this.isColumnVisible("Diff");
    const showCommitted = this.isColumnVisible("Committed");
    const showId = this.isColumnVisible("ID");
    const maxGraphWidth = this.computeGraphMaxWidth();
    this.graph.adaptToMaxWidth(maxGraphWidth);
    const messageIndent = Math.max(this.graph.getWidth() + this.config.grid.offsetX, 0);
    const html = renderCommitRows({
      commits: this.commits,
      commitHead: this.commitHead,
      branchHead: this.gitBranchHead,
      messageIndent,
      rowIndent: (i) => this.graph.getRowIndent(i),
      showDiff,
      diffDisplay: viewState.diffDisplay ?? "Size",
      showCommitted,
      showId,
      config: this.config,
      avatars: this.avatars,
      vertexColour: (i) => this.graph.getVertexColour(i),
      laneColour: (i) => this.laneColour(i)
    });
    this.tableElem.innerHTML = "<table>" + html + "</table>";
    this.footerElem.innerHTML = this.moreCommitsAvailable
      ? '<div id="loadMoreCommitsBtn" class="roundedBtn">' + l10n.loadMore + "</div>"
      : "";
    this.applyTableLayout();
    // Rendering replaces every row, so an active filter has to be re-applied
    // or a refresh or "load more" would silently reveal filtered-out commits.
    if (this.commitFilterText !== "") {
      this.applyCommitFilter(this.commitFilterText);
    }
    this.findWidget.refresh();

    if (this.moreCommitsAvailable) {
      document.getElementById("loadMoreCommitsBtn")!.addEventListener("click", () => {
        (<HTMLElement>document.getElementById("loadMoreCommitsBtn")!.parentNode!).innerHTML =
          '<h2 id="loadingHeader">' + svgIcons.loading + l10n.loading + "</h2>";
        this.maxCommits += this.config.loadMoreCommits;
        this.saveState();
        this.requestLoadCommits(true, () => {});
      });
    }


    addListenerToClass("commit", "contextmenu", (e: Event) => {
      e.stopPropagation();
      let sourceElem = <HTMLElement>(<Element>e.target).closest(".commit")!;
      let hash = sourceElem.dataset.hash!;
      showContextMenu(
        <MouseEvent>e,
        [
          {
            title: l10n.addTag + ELLIPSIS,
            onClick: () => {
              showFormDialog(
                l10n.dialogAddTagTitle.replace("{0}", "<b><i>" + abbrevCommit(hash) + "</i></b>"),
                [
                  { type: "text-ref" as const, name: l10n.dialogAddTagName, default: "" },
                  {
                    type: "select" as const,
                    name: l10n.dialogAddTagType,
                    default: "annotated",
                    options: [
                      { name: l10n.dialogAddTagTypeAnnotated, value: "annotated" },
                      { name: l10n.dialogAddTagTypeLightweight, value: "lightweight" }
                    ]
                  },
                  {
                    type: "text" as const,
                    name: l10n.dialogAddTagMessage,
                    default: "",
                    placeholder: l10n.dialogAddTagOptional
                  }
                ],
                l10n.dialogAddTagSubmit,
                (values) => {
                  sendMessage({
                    command: "addTag",
                    repo: this.currentRepo!,
                    tagName: values[0],
                    commitHash: hash,
                    lightweight: values[1] === "lightweight",
                    message: values[2],
                    force: false
                  });
                },
                sourceElem
              );
            }
          },
          {
            title: l10n.createBranch + ELLIPSIS,
            onClick: () => {
              showRefInputDialog(
                l10n.dialogCreateBranchTitle.replace(
                  "{0}",
                  "<b><i>" + abbrevCommit(hash) + "</i></b>"
                ),
                "",
                l10n.dialogCreateBranchSubmit,
                (name) => {
                  sendMessage({
                    command: "createBranch",
                    repo: this.currentRepo!,
                    branchName: name,
                    commitHash: hash,
                    force: false
                  });
                },
                sourceElem
              );
            }
          },
          null,
          {
            title: l10n.checkout + ELLIPSIS,
            onClick: () => {
              showConfirmationDialog(
                l10n.dialogCheckoutConfirm.replace(
                  "{0}",
                  "<b><i>" + abbrevCommit(hash) + "</i></b>"
                ),
                () => {
                  sendMessage({
                    command: "checkoutCommit",
                    repo: this.currentRepo!,
                    commitHash: hash
                  });
                },
                sourceElem
              );
            }
          },
          {
            title: l10n.cherryPick + ELLIPSIS,
            onClick: () => {
              if (this.commits[this.commitLookup[hash]].parentHashes.length === 1) {
                showConfirmationDialog(
                  l10n.dialogCherryPickConfirm.replace(
                    "{0}",
                    "<b><i>" + abbrevCommit(hash) + "</i></b>"
                  ),
                  () => {
                    sendMessage({
                      command: "cherrypickCommit",
                      repo: this.currentRepo!,
                      commitHash: hash,
                      parentIndex: 0
                    });
                  },
                  sourceElem
                );
              } else {
                let options = this.commits[this.commitLookup[hash]].parentHashes.map(
                  (parentHash, index) => ({
                    name:
                      abbrevCommit(parentHash) +
                      (typeof this.commitLookup[parentHash] === "number"
                        ? ": " + this.commits[this.commitLookup[parentHash]].message
                        : ""),
                    value: (index + 1).toString()
                  })
                );
                showSelectDialog(
                  l10n.dialogCherryPickConfirm.replace(
                    "{0}",
                    "<b><i>" + abbrevCommit(hash) + "</i></b>"
                  ),
                  "1",
                  options,
                  l10n.dialogYesCherryPick,
                  (parentIndex) => {
                    sendMessage({
                      command: "cherrypickCommit",
                      repo: this.currentRepo!,
                      commitHash: hash,
                      parentIndex: parseInt(parentIndex)
                    });
                  },
                  sourceElem
                );
              }
            }
          },
          {
            title: l10n.revert + ELLIPSIS,
            onClick: () => {
              if (this.commits[this.commitLookup[hash]].parentHashes.length === 1) {
                showConfirmationDialog(
                  l10n.dialogRevertConfirm.replace(
                    "{0}",
                    "<b><i>" + abbrevCommit(hash) + "</i></b>"
                  ),
                  () => {
                    sendMessage({
                      command: "revertCommit",
                      repo: this.currentRepo!,
                      commitHash: hash,
                      parentIndex: 0
                    });
                  },
                  sourceElem
                );
              } else {
                let options = this.commits[this.commitLookup[hash]].parentHashes.map(
                  (parentHash, index) => ({
                    name:
                      abbrevCommit(parentHash) +
                      (typeof this.commitLookup[parentHash] === "number"
                        ? ": " + this.commits[this.commitLookup[parentHash]].message
                        : ""),
                    value: (index + 1).toString()
                  })
                );
                showSelectDialog(
                  l10n.dialogRevertConfirm.replace(
                    "{0}",
                    "<b><i>" + abbrevCommit(hash) + "</i></b>"
                  ),
                  "1",
                  options,
                  l10n.dialogYesRevert,
                  (parentIndex) => {
                    sendMessage({
                      command: "revertCommit",
                      repo: this.currentRepo!,
                      commitHash: hash,
                      parentIndex: parseInt(parentIndex)
                    });
                  },
                  sourceElem
                );
              }
            }
          },
          null,
          {
            title: l10n.merge + ELLIPSIS,
            onClick: () => {
              showCheckboxDialog(
                l10n.dialogMergeConfirm
                  .replace("{0}", `<b><i>${abbrevCommit(hash)}</i></b>`)
                  .replace("{1}", `<b>${l10n.labelCurrentBranch}</b>`),
                l10n.dialogMergeNoFastForward,
                true,
                l10n.dialogYesMerge,
                (createNewCommit) => {
                  sendMessage({
                    command: "mergeCommit",
                    repo: this.currentRepo!,
                    commitHash: hash,
                    createNewCommit: createNewCommit
                  });
                },
                null
              );
            }
          },
          {
            title: l10n.reset + ELLIPSIS,
            onClick: () => {
              showSelectDialog(
                l10n.dialogResetConfirm
                  .replace("{0}", `<b>${l10n.labelCurrentBranch}</b>`)
                  .replace("{1}", "<b><i>" + abbrevCommit(hash) + "</i></b>"),
                "mixed",
                [
                  { name: l10n.dialogResetSoft, value: "soft" },
                  { name: l10n.dialogResetMixed, value: "mixed" },
                  { name: l10n.dialogResetHard, value: "hard" }
                ],
                l10n.dialogYesReset,
                (mode) => {
                  sendMessage({
                    command: "resetToCommit",
                    repo: this.currentRepo!,
                    commitHash: hash,
                    resetMode: <GitResetMode>mode
                  });
                },
                sourceElem
              );
            }
          },
          ...this.reviews.commitMenuItems(hash, this.selection.getSelected()),
          null,
          {
            title: l10n.copyCommitHash,
            onClick: () => {
              sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash });
            }
          }
        ],
        sourceElem
      );
    });
    addListenerToClass("commit", "click", (e: Event) => {
      const sourceElem = <HTMLElement>(<Element>e.target).closest(".commit")!;
      const hash = sourceElem.dataset.hash;
      if (hash === undefined) {
        return;
      }
      const gesture = readSelectionGesture(<MouseEvent>e);
      const hashes = this.commits.map((commit) => commit.hash);
      this.selection.apply(gesture, hashes.indexOf(hash), hashes);
      this.workingTreeOpen = false;
      this.renderSelection();

      // Clicking picks commits out; it never opens one. Opening is the double
      // click, so a first click can always be the start of a selection.
      if (this.selection.size() === 1 && this.selection.has(hash)) {
        this.previewCommitFiles(hash);
      }
    });
    // The uncommitted row opens on a single click: it is one row that always
    // means the same thing, so there is no selection to build up first.
    addListenerToClass("unsavedChanges", "click", () => this.openWorkingTree());
    // A double click opens the panel on what the row selects; a single click
    // already chose it.
    addListenerToClass("unsavedChanges", "dblclick", () => this.filesPanel.show());
    addListenerToClass("commit", "dblclick", (e: Event) => {
      const sourceElem = <HTMLElement>(<Element>e.target).closest(".commit")!;
      const hash = sourceElem.dataset.hash;
      if (hash === undefined) {
        return;
      }
      // The side panel is where a commit opens: a double click shows it there.
      this.filesPanel.show();
      this.selectOnly(hash);
    });
    addListenerToClass("gitRef", "contextmenu", (e: Event) => {
      e.stopPropagation();
      let sourceElem = <HTMLElement>(<Element>e.target).closest(".gitRef")!;
      let refName = unescapeHtml(sourceElem.dataset.name!),
        menu: ContextMenuElement[],
        copyType: string,
        copyTitle: string;
      if (sourceElem.classList.contains("tag")) {
        menu = [
          {
            title: l10n.deleteTag + ELLIPSIS,
            onClick: () => {
              showConfirmationDialog(
                l10n.dialogDeleteConfirm
                  .replace("{0}", l10n.labelTag)
                  .replace("{1}", "<b><i>" + escapeHtml(refName) + "</i></b>"),
                () => {
                  sendMessage({ command: "deleteTag", repo: this.currentRepo!, tagName: refName });
                },
                null
              );
            }
          },
          ...this.pushMenuItems("tag", refName, null)
        ];
        copyType = "Tag Name";
        copyTitle = l10n.copyTagName;
      } else {
        if (sourceElem.classList.contains("head")) {
          menu = [];
          if (this.gitBranchHead !== refName) {
            menu.push({
              title: l10n.checkoutBranch,
              onClick: () => this.checkoutBranchAction(sourceElem, refName)
            });
          }
          menu.push({
            title: l10n.renameBranch + ELLIPSIS,
            onClick: () => {
              showRefInputDialog(
                l10n.dialogRenameBranchTitle.replace(
                  "{0}",
                  "<b><i>" + escapeHtml(refName) + "</i></b>"
                ),
                refName,
                l10n.dialogRenameBranchSubmit,
                (newName) => {
                  sendMessage({
                    command: "renameBranch",
                    repo: this.currentRepo!,
                    oldName: refName,
                    newName: newName
                  });
                },
                null
              );
            }
          });
          menu.push(...this.pushMenuItems("branch", refName, null));
          if (this.gitBranchHead !== refName) {
            menu.push(
              {
                title: l10n.deleteBranch + ELLIPSIS,
                onClick: () => {
                  showCheckboxDialog(
                    l10n.dialogDeleteConfirm
                      .replace("{0}", l10n.labelBranch)
                      .replace("{1}", "<b><i>" + escapeHtml(refName) + "</i></b>"),
                    l10n.dialogDeleteForceDelete,
                    false,
                    l10n.deleteBranch,
                    (forceDelete) => {
                      sendMessage({
                        command: "deleteBranch",
                        repo: this.currentRepo!,
                        branchName: refName,
                        forceDelete: forceDelete
                      });
                    },
                    null
                  );
                }
              },
              {
                title: l10n.merge + ELLIPSIS,
                onClick: () => {
                  showCheckboxDialog(
                    l10n.dialogMergeConfirm
                      .replace("{0}", "<b><i>" + escapeHtml(refName) + "</i></b>")
                      .replace("{1}", l10n.labelCurrentBranch),
                    l10n.dialogMergeNoFastForward,
                    true,
                    l10n.dialogYesMerge,
                    (createNewCommit) => {
                      sendMessage({
                        command: "mergeBranch",
                        repo: this.currentRepo!,
                        branchName: refName,
                        createNewCommit: createNewCommit
                      });
                    },
                    null
                  );
                }
              }
            );
          }
        } else {
          // A remote-tracking ref's name is "<remote>/<branch>"; the remote
          // name never contains a slash, so only the first one splits it.
          const slash = refName.indexOf("/");
          const remoteName = refName.slice(0, slash);
          const remoteBranchOnly = refName.slice(slash + 1);
          menu = [
            {
              title: l10n.checkoutBranch + ELLIPSIS,
              onClick: () => this.checkoutBranchAction(sourceElem, refName)
            },
            {
              title: l10n.merge + ELLIPSIS,
              onClick: () => {
                showCheckboxDialog(
                  l10n.dialogMergeConfirm
                    .replace("{0}", "<b><i>" + escapeHtml(refName) + "</i></b>")
                    .replace("{1}", l10n.labelCurrentBranch),
                  l10n.dialogMergeNoFastForward,
                  true,
                  l10n.dialogYesMerge,
                  (createNewCommit) => {
                    sendMessage({
                      command: "mergeBranch",
                      repo: this.currentRepo!,
                      branchName: refName,
                      createNewCommit: createNewCommit
                    });
                  },
                  null
                );
              }
            },
            {
              title: l10n.pullIntoCurrentBranch + ELLIPSIS,
              onClick: () => {
                showConfirmationDialog(
                  l10n.dialogPullBranchConfirm
                    .replace("{0}", "<b><i>" + escapeHtml(refName) + "</i></b>")
                    .replace("{1}", l10n.labelCurrentBranch),
                  () => {
                    sendMessage({
                      command: "pullBranch",
                      repo: this.currentRepo!,
                      remote: remoteName,
                      branchName: remoteBranchOnly
                    });
                  },
                  null
                );
              }
            },
            {
              title: l10n.deleteRemoteBranch + ELLIPSIS,
              onClick: () => {
                showConfirmationDialog(
                  l10n.dialogDeleteConfirm
                    .replace("{0}", l10n.labelBranch)
                    .replace("{1}", "<b><i>" + escapeHtml(refName) + "</i></b>"),
                  () => {
                    sendMessage({
                      command: "deleteRemoteBranch",
                      repo: this.currentRepo!,
                      remote: remoteName,
                      branchName: remoteBranchOnly
                    });
                  },
                  null
                );
              }
            }
          ];
        }
        copyType = "Branch Name";
        copyTitle = l10n.copyBranchName;
      }
      if (sourceElem.classList.contains("head")) menu.push(...this.reviews.branchMenuItems(refName));
      menu.push(null, {
        title: copyTitle,
        onClick: () => {
          sendMessage({ command: "copyToClipboard", type: copyType, data: refName });
        }
      });
      showContextMenu(<MouseEvent>e, menu, sourceElem);
    });
    addListenerToClass("gitRef", "click", (e: Event) => e.stopPropagation());
    addListenerToClass("gitRef", "dblclick", (e: Event) => {
      e.stopPropagation();
      hideDialogAndContextMenu();
      let sourceElem = <HTMLElement>(<Element>e.target).closest(".gitRef")!;
      this.checkoutBranchAction(sourceElem, unescapeHtml(sourceElem.dataset.name!));
    });
  }
  /**
   * Wires dragging a branch or tag badge from one commit row onto another.
   *
   * The badge carries the ref, the row under the pointer is highlighted while
   * it hovers, and the drop opens a menu rather than acting: a ref landing on
   * a commit is ambiguous -- a branch could move, reset or rebase there -- so
   * the user still says which, and every choice confirms before Git runs.
   */
  private registerRefDragAndDrop() {
    this.tableElem.addEventListener("contextmenu", (e: MouseEvent) => {
      const header = (<Element>e.target).closest<HTMLElement>("#tableColHeaders");
      if (header === null) {
        return;
      }
      e.stopPropagation();
      const mark = (visible: boolean) => (visible ? "✓ " : "   ");
      showContextMenu(
        e,
        [
          {
            title: `${mark(this.isColumnVisible("Diff"))}${l10n.diff}`,
            onClick: () => this.toggleColumnVisibility("Diff")
          },
          {
            title: `${mark(this.isColumnVisible("Committed"))}${l10n.dev}`,
            onClick: () => this.toggleColumnVisibility("Committed")
          },
          {
            title: `${mark(this.isColumnVisible("ID"))}${l10n.id}`,
            onClick: () => this.toggleColumnVisibility("ID")
          }
        ],
        header
      );
    });

    this.tableElem.addEventListener(
      "click",
      (e: MouseEvent) => {
        const pill = (<Element>e.target).closest<HTMLElement>(".idHashPill");
        const hash = pill?.dataset.hash;
        if (pill === null || hash === undefined || hash === "") {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash });
        const original = pill.dataset.abbrev ?? pill.textContent ?? "";
        pill.dataset.abbrev = original;
        pill.textContent = "Copied!";
        pill.classList.add("copied");
        window.setTimeout(() => {
          pill.textContent = original;
          pill.classList.remove("copied");
        }, 800);
      },
      true
    );

    this.tableElem.addEventListener("dragstart", (e: DragEvent) => {
      const badge = (<Element>e.target).closest<HTMLElement>("[data-drag-ref-type]");
      if (badge === null || e.dataTransfer === null) {
        return;
      }
      const name = badge.dataset.dragRefName;
      const ref = readDraggedRef({
        dragRefType: badge.dataset.dragRefType,
        dragRefName: name === undefined ? undefined : unescapeHtml(name),
        tagtype: badge.dataset.tagtype
      });
      if (ref === null) {
        return;
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(REF_DRAG_MIME, serializeDraggedRef(ref));
      // So a drop outside the graph -- an editor, a terminal -- pastes the
      // ref's name instead of nothing.
      e.dataTransfer.setData("text/plain", ref.name);
    });

    this.tableElem.addEventListener("dragend", () => this.clearCommitDropTarget());

    this.tableElem.addEventListener("dragover", (e: DragEvent) => {
      // The payload itself is unreadable until the drop, by design: only the
      // list of types is exposed while the drag is in flight, and that is
      // enough to know this drag is one of ours.
      if (e.dataTransfer === null || !e.dataTransfer.types.includes(REF_DRAG_MIME)) {
        return;
      }
      const row = this.dropTargetRow(e);
      if (row === null) {
        return;
      }
      // Without this the drop never fires: the default is to reject it.
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      this.setCommitDropTarget(row);
    });

    this.tableElem.addEventListener("dragleave", (e: DragEvent) => {
      const row = this.dropTargetRow(e);
      // Moving between cells of the same row leaves it without leaving it, so
      // the highlight only clears once the pointer is outside the row itself.
      if (row !== null && row === this.commitDropTarget && !row.contains(<Node>e.relatedTarget)) {
        this.clearCommitDropTarget();
      }
    });

    this.tableElem.addEventListener("drop", (e: DragEvent) => {
      const row = this.dropTargetRow(e);
      this.clearCommitDropTarget();
      if (e.dataTransfer === null || row === null) {
        return;
      }
      const ref = parseDraggedRef(e.dataTransfer.getData(REF_DRAG_MIME));
      const hash = row.dataset.hash;
      if (ref === null || hash === undefined || hash === UNCOMMITTED) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.showDroppedRefMenu(ref, hash, row, e);
    });
  }

  /** The commit row a drag event is over, or null when it is over none. */
  private dropTargetRow(e: DragEvent): HTMLElement | null {
    return e.target === null ? null : (<Element>e.target).closest<HTMLElement>("tr.commit");
  }

  private setCommitDropTarget(row: HTMLElement) {
    if (this.commitDropTarget === row) {
      return;
    }
    this.clearCommitDropTarget();
    this.commitDropTarget = row;
    row.classList.add("dropTarget");
  }

  private clearCommitDropTarget() {
    if (this.commitDropTarget !== null) {
      this.commitDropTarget.classList.remove("dropTarget");
      this.commitDropTarget = null;
    }
  }

  /** Offers what the dropped ref can do to the commit it landed on. */
  private showDroppedRefMenu(ref: DraggedRef, hash: string, row: HTMLElement, e: DragEvent) {
    const kinds = dropActionsFor(ref, { currentBranch: this.gitBranchHead });
    if (kinds.length === 0) {
      return;
    }
    const refName = escapeHtml(ref.name);
    const target = abbrevCommit(hash);
    const titles: Record<DropActionKind, string> = {
      moveBranch: l10n.dropMoveBranch.replace("{0}", refName).replace("{1}", target),
      resetHead: l10n.dropResetHead.replace("{0}", refName).replace("{1}", target),
      rebase: l10n.dropRebase.replace("{0}", refName).replace("{1}", target),
      moveTag: l10n.dropMoveTag.replace("{0}", refName).replace("{1}", target)
    };
    // A DragEvent is a MouseEvent, so the menu opens at the drop point.
    showContextMenu(
      e,
      kinds.map((kind) => ({
        title: titles[kind] + ELLIPSIS,
        onClick: () => this.runDropAction(kind, ref, hash, row)
      })),
      row
    );
  }

  /** Confirms the chosen drop action, then asks the host to run it. */
  private runDropAction(kind: DropActionKind, ref: DraggedRef, hash: string, row: HTMLElement) {
    const refName = "<b><i>" + escapeHtml(ref.name) + "</i></b>";
    const target = "<b><i>" + abbrevCommit(hash) + "</i></b>";
    switch (kind) {
      case "moveBranch":
        showConfirmationDialog(
          l10n.dialogMoveBranchConfirm.replace("{0}", refName).replace("{1}", target),
          () =>
            sendMessage({
              command: "createBranch",
              repo: this.currentRepo!,
              branchName: ref.name,
              commitHash: hash,
              // The branch exists already -- moving it is the whole point --
              // so Git only obeys when told to overwrite it.
              force: true
            }),
          row
        );
        return;
      case "resetHead":
        showSelectDialog(
          l10n.dialogResetConfirm.replace("{0}", refName).replace("{1}", target),
          "mixed",
          [
            { name: l10n.dialogResetSoft, value: "soft" },
            { name: l10n.dialogResetMixed, value: "mixed" },
            { name: l10n.dialogResetHard, value: "hard" }
          ],
          l10n.dialogYesReset,
          (mode) =>
            sendMessage({
              command: "resetToCommit",
              repo: this.currentRepo!,
              commitHash: hash,
              resetMode: <GitResetMode>mode
            }),
          row
        );
        return;
      case "rebase":
        showCheckboxDialog(
          l10n.dialogRebaseConfirm.replace("{0}", refName).replace("{1}", target),
          l10n.dialogRebaseIgnoreDate,
          false,
          l10n.dialogYesRebase,
          (ignoreDate) =>
            sendMessage({
              command: "rebase",
              repo: this.currentRepo!,
              commitHash: hash,
              ignoreDate: ignoreDate
            }),
          row
        );
        return;
      case "moveTag":
        // The graph's refs carry no tag type, so an existing tag's kind is
        // only known when the badge was rendered with it. The form asks for it
        // rather than guessing: forcing the wrong kind would silently replace
        // an annotated tag object with a plain ref.
        showFormDialog(
          l10n.dialogMoveTagTitle.replace("{0}", refName).replace("{1}", target),
          [
            {
              type: "select",
              name: l10n.dialogAddTagType,
              default: ref.tagType ?? "annotated",
              options: [
                { name: l10n.dialogAddTagTypeAnnotated, value: "annotated" },
                { name: l10n.dialogAddTagTypeLightweight, value: "lightweight" }
              ]
            },
            {
              type: "text",
              name: l10n.dialogAddTagMessage,
              default: "",
              placeholder: l10n.dialogAddTagOptional
            }
          ],
          l10n.dialogMoveTagSubmit,
          (values) =>
            sendMessage({
              command: "addTag",
              repo: this.currentRepo!,
              tagName: ref.name,
              commitHash: hash,
              lightweight: values[0] === "lightweight",
              message: values[1],
              force: true
            }),
          row
        );
        return;
    }
  }

  private renderUncommitedChanges() {
    let dateTitle = getCommitTitleDate(this.commits[0].date);
    let dateCompact = getCompactCommitDate(this.commits[0].date);
    // The indent clears the graph lanes and renderTable puts it on every row.
    // This rewrite has to carry it too, or re-rendering the row alone leaves
    // its message sitting left of every commit beneath it.
    const row = document.getElementsByClassName("unsavedChanges")[0];
    const existingIndent =
      row.querySelector<HTMLElement>(".description")?.style.paddingLeft || "var(--message-indent, 28px)";
    row.innerHTML =
      '<td><span class="description" style="padding-left:' +
      existingIndent +
      '"><b>' +
      escapeHtml(this.commits[0].message) +
      "</b></span></td>" +
      // The asterisks are placeholder display text for the Dev and ID columns,
      // which have no value until the changes are committed. They are
      // deliberately not UNCOMMITTED: that constant is the commit hash
      // sentinel, and the two only coincide by accident. Both cells are
      // omitted when their column is hidden, or this row would not line up
      // with the rest of the table.
      (this.isColumnVisible("Committed")
        ? '<td class="committedCol text" title="' +
          escapeHtml(dateTitle) +
          '"><span class="committedMeta"><span class="committedDate">' +
          escapeHtml(dateCompact) +
          "</span></span></td>"
        : "") +
      (this.isColumnVisible("ID") ? '<td class="idCol text" title="*">*</td>' : "");
  }
  private renderShowLoading() {
    hideDialogAndContextMenu();
    this.graph.clear();
    this.tableElem.innerHTML =
      '<h2 id="loadingHeader">' + svgIcons.loading + l10n.loading + "</h2>";
    this.footerElem.innerHTML = "";
  }
  private checkoutBranchAction(sourceElem: HTMLElement, refName: string) {
    if (sourceElem.classList.contains("head")) {
      sendMessage({
        command: "checkoutBranch",
        repo: this.currentRepo!,
        branchName: refName,
        remoteBranch: null
      });
    } else if (sourceElem.classList.contains("remote")) {
      let refNameComps = refName.split("/");
      showRefInputDialog(
        l10n.dialogCreateBranchTitle.replace(
          "{0}",
          "<b><i>" + escapeHtml(sourceElem.dataset.name!) + "</i></b>"
        ),
        refNameComps[refNameComps.length - 1],
        l10n.checkoutBranch,
        (newBranch) => {
          sendMessage({
            command: "checkoutBranch",
            repo: this.currentRepo!,
            branchName: newBranch,
            remoteBranch: refName
          });
        },
        null
      );
    }
  }
  /** Colour of a commit's graph lane, taken from the configured palette. */
  private laneColour(index: number): string {
    const colours = this.config.graphColours;
    return colours.length === 0 ? "" : colours[this.graph.getVertexColour(index) % colours.length];
  }

  /**
   * Column widths are fixed by the stylesheet and never user-resizable: the
   * graph/message column still absorbs whatever space the fixed columns
   * beside it do not need, so it is never narrowed to fit a column of its own.
   */
  /**
   * Maximum pixel width the graph may occupy inside the first column while
   * keeping commit messages readable. Returns -1 when layout width is unknown.
   */
  private computeGraphMaxWidth(): number {
    const firstHeader = document.querySelector<HTMLElement>("#tableColHeaders th:first-child");
    const colWidth = firstHeader?.clientWidth ?? 0;
    if (colWidth <= 0) {
      return -1;
    }
    const MIN_MESSAGE_WIDTH = 200;
    if (colWidth > MIN_MESSAGE_WIDTH + 48) {
      return Math.max(48, Math.min(Math.floor(colWidth * 0.45), colWidth - MIN_MESSAGE_WIDTH));
    }
    return Math.max(32, Math.floor(colWidth * 0.35));
  }

  private applyTableLayout() {
    const maxGraphWidth = this.computeGraphMaxWidth();
    const gridChanged = this.graph.adaptToMaxWidth(maxGraphWidth);
    const rows = this.tableElem.querySelectorAll<HTMLElement>("tr[data-id]");
    for (let i = 0; i < rows.length; i++) {
      const id = Number(rows[i].dataset.id);
      const desc = rows[i].querySelector<HTMLElement>(".description");
      if (desc !== null && Number.isFinite(id)) {
        desc.style.paddingLeft = `${this.graph.getRowIndent(id)}px`;
      }
    }
    const measured = this.measureRowGrid();
    const verticalChanged =
      measured !== null &&
      (Math.abs(measured.pitch - this.config.grid.y) > 0.05 ||
        Math.abs(measured.firstCentre - this.config.grid.offsetY) > 0.05);
    if (gridChanged || verticalChanged) {
      this.renderGraph();
    }
  }

  /** Re-renders the table and graph after live style/display settings change. */
  public syncLayout() {
    if (this.commits.length > 0) {
      this.render();
    }
  }

  /* Observers */
  private observeWindowSizeChanges() {
    new ResizeObserver(() => {
      if (this.commits.length > 0) {
        this.applyTableLayout();
      }
    }).observe(this.tableElem);
    let windowWidth = window.outerWidth,
      windowHeight = window.outerHeight;
    window.addEventListener("resize", () => {
      if (windowWidth === window.outerWidth && windowHeight === window.outerHeight) {
        this.renderGraph();
      } else {
        windowWidth = window.outerWidth;
        windowHeight = window.outerHeight;
      }
    });
  }
  private observeWebviewStyleChanges() {
    let fontFamily = getVSCodeStyle("--vscode-editor-font-family");
    new MutationObserver(() => {
      let ff = getVSCodeStyle("--vscode-editor-font-family");
      if (ff !== fontFamily) {
        fontFamily = ff;
        this.repoDropdown.refresh();
      }
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  }
  /**
   * `#branchPanelSidebar`, `#findWidget`, and `#filesPanel` all pin themselves
   * below `#topBar` via `--top-bar-height`, a CSS variable that only ever had
   * a hardcoded 35px guess -- nothing kept it in sync with the bar's real
   * rendered height. Anything that makes the bar taller than that guess (a
   * webfont glyph metric, a DPI rounding difference, a future wider row) then
   * paints over the sidebar instead of pushing it down, since the bar sits at
   * a higher z-index. A `ResizeObserver` keeps the variable true to the DOM
   * instead of a number nobody re-measures.
   *
   * Nothing inside `#topBar` may size itself from `--top-bar-height` (see the
   * comment above `#controls` in main.css) -- that would make the height
   * this reads depend on the variable it writes, and a real run of exactly
   * that ran away to thousands of pixels within a few callbacks. Rounded and
   * compared against the last value regardless, as a second, independent
   * guard: `getBoundingClientRect()` can return fractionally different
   * results across reads that describe the same visual layout, and writing
   * one of those on every callback would re-trigger the observer forever.
   */
  private observeTopBarHeight() {
    const topBar = document.getElementById("topBar");
    if (topBar === null) {
      return;
    }
    let lastHeight = -1;
    const sync = () => {
      const height = Math.round(topBar.getBoundingClientRect().height);
      if (height === lastHeight) {
        return;
      }
      lastHeight = height;
      document.body.style.setProperty("--top-bar-height", `${height}px`);
    };
    sync();
    new ResizeObserver(sync).observe(topBar);
  }
  private observeWebviewScroll() {
    let active = window.scrollY > 0;
    this.scrollShadowElem.className = active ? "active" : "";
    document.addEventListener("scroll", () => {
      if (active !== window.scrollY > 0) {
        active = window.scrollY > 0;
        this.scrollShadowElem.className = active ? "active" : "";
      }
    });
  }

  /* Commit Details */
  /** Lists a commit's changed files in the side panel without opening the row. */
  private previewCommitFiles(hash: string) {
    if (this.previewHash !== hash) {
      this.fullDiffPanel.close();
    }
    this.previewHash = hash;
    // A revision replaces the working tree in the panel, so a reply still in
    // flight for the tree must not paint over it.
    this.workingTreeOpen = false;
    sendMessage({ command: "commitDetails", repo: this.currentRepo!, commitHash: hash });
  }

  /** Shows a commitDetails reply in the side panel while it is still the commit wanted. */
  public renderCommitDetails(commitDetails: GitCommitDetails, fileTree: GitFolder) {
    if (this.previewHash === commitDetails.hash) {
      this.fillFilesPanel(commitDetails, fileTree, commitDetails.hash);
      if (this.modalPendingHash === commitDetails.hash) {
        this.openCommitModal();
      }
    }
  }

  /**
   * Opens the working tree in the side panel.
   *
   * The uncommitted row is not a commit, so it has no details to expand; what
   * it has is a working tree, which the panel shows as its own surface.
   */
  private openWorkingTree() {
    if (!this.workingTreeOpen) {
      this.fullDiffPanel.close();
    }
    this.selection.clear();
    this.comparison = null;
    this.previewHash = null;
    this.workingTreeOpen = true;
    this.renderSelection();
    this.filesPanel.setContentLoading();
    sendMessage({ command: "workingTreeChanges", repo: this.currentRepo! });
    sendMessage({ command: "authorIdentity", repo: this.currentRepo! });
  }

  /** Renders the working tree the host reported, while the panel still wants it. */
  public renderWorkingTreeChanges(changes: GitWorkingTreeChange[], error: string | null) {
    if (!this.workingTreeOpen) {
      return;
    }
    this.workingTree = changes;
    this.rerenderFiles = () => this.changesCard.render(changes, error, this.filesLayout);
    this.rerenderFiles();
    this.composer.render();
  }

  /** Takes the identity the host read, and shows it on an open commit form. */
  public renderAuthorIdentity(name: string, email: string, scope: string | null, error: string | null) {
    this.composer.setIdentity(name, email, scope, error);
    if (this.workingTreeOpen) {
      this.composer.render();
    }
  }

  /** Closes out a change of the configured identity, then reads it back. */
  public afterSetAuthorIdentity(status: GitCommandStatus) {
    this.composer.afterSetIdentity(status, l10n.ncdUnableToSetAuthor);
  }

  /**
   * Closes out a commit. On success the message is cleared and the graph is
   * re-read, so the new commit replaces the row the user was standing on.
   */
  public afterCommit(status: GitCommandStatus) {
    if (status !== null) {
      showErrorDialog(l10n.changesUnableToCommit, status, null);
      return;
    }
    this.composer.reset();
    if (this.workingTreeOpen) {
      sendMessage({ command: "workingTreeChanges", repo: this.currentRepo! });
    }
    // Soft: committing adds a row at the top, and the user should stay where
    // they were rather than be sent back through a loading state.
    this.refresh(false);
  }

  /**
   * Closes out a working-tree action: a failure is shown with Git's own words,
   * and either way the tree and the graph are re-read, because the change count
   * on the uncommitted row moves with it.
   */
  public afterWorkingTreeAction(status: GitCommandStatus, title: string) {
    if (status !== null) {
      showErrorDialog(title, status, null);
    }
    if (this.workingTreeOpen) {
      sendMessage({ command: "workingTreeChanges", repo: this.currentRepo! });
    }
    // Soft: staging a file changes a count, not the user's place in history.
    this.refresh(false);
  }

  /** A working-tree row opens in the docked panel, as a commit's file does. */
  /** Sends one stage, unstage, or (already confirmed) discard to the host. */
  private changeIndex(action: "stage" | "unstage" | "discard", change: GitWorkingTreeChange) {
    const repo = this.currentRepo!;
    const files = [change.path];
    if (action === "stage") {
      sendMessage({ command: "stageFiles", repo, files });
    } else if (action === "unstage") {
      sendMessage({ command: "unstageFiles", repo, files });
    } else {
      sendMessage({ command: "discardFiles", repo, files, untracked: change.status === "U" });
    }
  }

  /** Opens one working-tree change in the docked diff panel. */
  private openWorkingTreeDiff(change: GitWorkingTreeChange) {
    this.fullDiffPanel.open(change.path);
    sendMessage({
      command: "fullDiffContent",
      repo: this.currentRepo!,
      fromHash: UNCOMMITTED,
      toHash: UNCOMMITTED,
      oldFilePath: change.oldPath ?? change.path,
      newFilePath: change.path,
      // An untracked file has no old side at all, which is what "added" means
      // to the query; a conflicted one diffs as a modification.
      type: change.status === "U" ? "A" : change.status === "C" ? "M" : change.status,
      staged: change.staged
    });
  }

  /** Fills the side panel with one revision's changed files. */
  private fillFilesPanel(commitDetails: GitCommitDetails, fileTree: GitFolder, hash: string) {
    // A revision has nothing to commit, so the area under its files shows the
    // revision itself in place of the commit form.
    this.dockCommit = this.dockCommitFor(commitDetails);
    this.filesPanel.setFooter(renderCommitDock(this.dockCommit, this.dockBodyCollapsed));
    this.rerenderFiles = () => {
      this.filesPanel.setContent(
        renderCommitFilesCard(fileTree, commitDetails.fileChanges, this.filesLayout)
      );
      this.registerFileTreeListeners(fileTree, hash, hash);
    };
    this.rerenderFiles();
  }


  /**
   * Wires the changed-file list in the side panel. The revisions are passed in
   * because the same list serves one commit and a two-commit comparison.
   */
  private registerFileTreeListeners(fileTree: GitFolder, fromHash: string, toHash: string) {
    addListenerToClass("gitFolder", "click", (e) => {
      const sourceElem = <HTMLElement>(<Element>e.target!).closest(".gitFolder");
      const parent = sourceElem.parentElement!;
      parent.classList.toggle("closed");
      const isOpen = !parent.classList.contains("closed");
      parent.children[0].children[0].innerHTML = isOpen
        ? svgIcons.openFolder
        : svgIcons.closedFolder;
      foldElement(<HTMLElement>parent.children[1], isOpen);
      alterGitFileTree(fileTree, decodeURIComponent(sourceElem.dataset.folderpath!), isOpen);
      this.saveState();
    });
    // A single click shows the file in the docked panel; a double click hands
    // it to the editor's own diff view, which is the only way to edit it.
    addListenerToClass("gitFile", "click", (e) => {
      const file = readClickedFile(e);
      if (file === null) {
        return;
      }
      this.fullDiffPanel.open(file.newFilePath);
      sendMessage({
        command: "fullDiffContent",
        repo: this.currentRepo!,
        fromHash,
        toHash,
        oldFilePath: file.oldFilePath,
        newFilePath: file.newFilePath,
        type: file.type
      });
    });
    addListenerToClass("gitFile", "dblclick", (e) => {
      const file = readClickedFile(e);
      if (file === null) {
        return;
      }
      // A configured diff tool takes the double click over, because that is
      // what configuring one means; with none the host's own diff view still
      // answers it, as it always has.
      const tool = diffTool(viewState.tools);
      if (tool !== null) {
        sendMessage({
          command: "runTool",
          repo: this.currentRepo!,
          program: tool.command,
          args: [...tool.diffArgs],
          diff: {
            oldFilePath: file.oldFilePath,
            newFilePath: file.newFilePath,
            fromHash,
            toHash,
            type: file.type
          }
        });
        return;
      }
      sendMessage({
        command: "viewDiff",
        repo: this.currentRepo!,
        commitHash: toHash,
        oldFilePath: file.oldFilePath,
        newFilePath: file.newFilePath,
        type: file.type
      });
    });
  }
}

/** The change a click landed on, or null when the row has no viewable diff. */
function readClickedFile(e: Event) {
  const sourceElem = <HTMLElement>(<Element>e.target).closest(".gitFile")!;
  if (!sourceElem.classList.contains("gitDiffPossible")) {
    return null;
  }
  return {
    oldFilePath: decodeURIComponent(sourceElem.dataset.oldfilepath!),
    newFilePath: decodeURIComponent(sourceElem.dataset.newfilepath!),
    type: <GitFileChangeType>sourceElem.dataset.type
  };
}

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
applyUiDensity(viewState.uiDensity);
applyGraphPrimaryColour(viewState.graphColours);
try {
  const savedCols = JSON.parse(localStorage.getItem("commits.columnVisibility") ?? "null") as
    | Partial<{ Diff: boolean; Committed: boolean; ID: boolean }>
    | null;
  if (savedCols && typeof savedCols === "object") {
    viewState.columnVisibility = {
      Diff: typeof savedCols.Diff === "boolean" ? savedCols.Diff : viewState.columnVisibility.Diff !== false,
      Committed: typeof savedCols.Committed === "boolean" ? savedCols.Committed : viewState.columnVisibility.Committed,
      ID: typeof savedCols.ID === "boolean" ? savedCols.ID : viewState.columnVisibility.ID
    };
  }
} catch {
  // Ignore storage failures.
}

let gitGraph!: GitGraphView;

/** Builds the view. The host installs its transport before calling this. */
export function startCommitsView() {
  // A VS Code review tab shows one review and no graph (ADR-019).
  if (viewState.reviewSurface !== undefined) {
    const surface = viewState.reviewSurface;
    void followUpForSurface(surface.repo)
      .catch(() => undefined)
      .then((decorate) => startReviewSurface(surface, decorate));
    return;
  }
  // Before the view is built, so the loads its constructor starts are the
  // first thing the activity light reports rather than the first it misses.
  initActivityIndicator(() => gitGraph?.refresh(true));
  gitGraph = new GitGraphView(
    viewState.repos,
    viewState.lastActiveRepo,
    { ...configFromViewState(), grid: { x: 16, y: 24, offsetX: 8, offsetY: 12 } },
    vscode.getState()
  );
  observeExternalUrls();
  observeRefreshShortcut(gitGraph);
}

/**
 * Re-applies the current global `viewState` to the already-built view, for a
 * host that lets settings take effect without reopening the page. No-op
 * before `startCommitsView` has run.
 */
export function applyLiveSettings(): void {
  refreshShortcutKey = viewState.refreshShortcutKey;
  try {
    localStorage.removeItem("commits.columnVisibility");
  } catch {
    // Ignore storage failures.
  }
  applyUiDensity(viewState.uiDensity);
  applyGraphPrimaryColour(viewState.graphColours);
  gitGraph?.updateConfig(configFromViewState());
  // The button set is read from settings too -- a tool configured a moment ago
  // belongs on the bar now, not after the next branch load.
  gitGraph?.renderToolbar();
  gitGraph?.syncLayout();
  gitGraph?.refresh(false);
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
          defaultRemote: msg.defaultRemote ?? null,
          remoteTags: msg.remoteTags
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
      gitGraph.loadCommits(msg.commits, msg.head, msg.moreCommitsAvailable, msg.hard);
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

function generateGitFileTree(gitFiles: GitFileChange[]) {
  return buildFileTree(gitFiles.map((gitFile) => gitFile.newFilePath));
}
function generateGitFileTreeHtml(folder: GitFolder, gitFiles: GitFileChange[]) {
  return renderFileTree(folder, (index, name) => renderCommitFileRow(gitFiles[index], name));
}
/** A revision's or a comparison's files, in the card the working tree's changes use. */
function renderCommitFilesCard(folder: GitFolder, gitFiles: GitFileChange[], layout: FileLayout) {
  return renderFilesCard(
    l10n.ncdFilesHeading,
    gitFiles.length,
    sumChanges(gitFiles),
    layout === "list"
      ? renderFileList(
          gitFiles.map((file) => file.newFilePath),
          (index, name, parent) => renderCommitFileRow(gitFiles[index], name, parent)
        )
      : generateGitFileTreeHtml(folder, gitFiles),
    layout
  );
}
function alterGitFileTree(folder: GitFolder, folderPath: string, open: boolean) {
  let path = folderPath.split("/"),
    i,
    cur = folder;
  for (i = 0; i < path.length; i++) {
    if (typeof cur.contents[path[i]] !== "undefined") {
      cur = <GitFolder>cur.contents[path[i]];
      if (i === path.length - 1) {
        cur.open = open;
        return;
      }
    } else {
      return;
    }
  }
}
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
  hideContextMenuIfOpen();
  if (e.defaultPrevented) return;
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

/** Closes whichever of the two overlays is open, so Escape dismisses either. */
function hideDialogAndContextMenu() {
  if (isDialogOpen()) {
    hideDialog();
  }
  hideContextMenuIfOpen();
}
