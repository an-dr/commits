/**
 * The Review view: one review on its own surface, apart from the graph
 * (ADR-019). Files on the left, the selected file with its comment threads in
 * the middle, every comment on the right. Each change is saved at once.
 *
 * The desktop app mounts it over the graph in the one window; the VS Code
 * extension mounts it as the whole page of an editor tab.
 */
import type { GitFileChange } from "@an-dr/commits-core-protocol/git";
import type { Review, ReviewThread, ReviewVerdict } from "@an-dr/commits-core-protocol/review";
import { captureAnchor, splitLines } from "@an-dr/commits-core-review/anchor";
import {
  addThread,
  deleteComment,
  deleteThread,
  editComment,
  reply,
  setFileReviewed,
  setThreadStatus,
  setVerdict,
  type EditContext
} from "@an-dr/commits-core-review/edit";
import { AGENT_TODO_FILE, renderAgentTodo, renderMarkdown } from "@an-dr/commits-core-review/export";
import { changedNewLines, lineDiff, type DiffRow } from "@an-dr/commits-core-review/lineDiff";
import { showContextMenu } from "../contextMenu";
import { showConfirmationDialog, showErrorDialog } from "../dialog";
import { handleDiffViewClick, newDiffViewState, renderDiffView, rowsFromLineDiff, syncSideBySidePanes, type DiffViewState } from "../diffView";
import { escapeHtml } from "../utils/html";
import { toolbarIcons } from "../utils/icons";
import { renderFilesCard } from "../changesPanelRender";
import {
  clampDiffScale as clampScale,
  DIFF_SCALE_STEP as SCALE_STEP,
  hangWrappedLines,
  MAX_DIFF_SCALE as MAX_SCALE,
  MIN_DIFF_SCALE as MIN_SCALE,
  readDiffPrefs,
  saveDiffPrefs
} from "../diffPrefs";
import { isPanelMode, nextPanelMode, type PanelMode } from "../panelMode";
import { renderTabBarHtml } from "../tabBar";
import { sumChanges } from "../commitDetailsDock";
import { renderCommitFileRow } from "../commitFileRow";
import { buildFileTree, renderFileList, renderFileTree, type FileLayout } from "../fileTree";
import * as client from "./reviewClient";
import { widgetSettings } from "../widgetSettings";
import type { GitFolder } from "../webviewTypes";
import { l10n } from "../strings";

export interface ReviewViewOptions {
  repo: string;
  /** Git `user.name`, recorded on every comment. */
  author: string;
  /** The Back button: returns to the graph. */
  onBack: () => void;
  /** Shows the menu of reviews under `anchor`, to go to another one. */
  onShowReviews: (anchor: HTMLElement) => void;
  /** Called after every saved change, so the graph can refresh its marks. */
  onSaved?: (review: Review) => void;
  /**
   * False for a review not stored yet: a review exists only while it has a
   * comment, so it is written with its first comment and deleted with its last.
   */
  saved?: boolean;
  /** Extra content above the files, such as the follow-up banner. */
  banner?: (review: Review) => string;
  /** Wires the banner's buttons after each render. */
  bindBanner?: (root: HTMLElement, review: Review) => void;
}

interface FileView {
  path: string;
  /** Rows of the whole file; unchanged files have only `same` rows. */
  rows: DiffRow[];
  changed: Set<number>;
  newLines: string[];
  oldLines: string[];
  /** True when the file has no new side (deleted, or binary). */
  noNewSide: boolean;
}


export class ReviewView {
  private review: Review;
  private readOnly: boolean;
  private changes: GitFileChange[] = [];
  private allFiles: string[] | null = null;
  /** The main window's file layout, and its folders the reader closed. */
  private layout: FileLayout = "tree";
  private readonly closedFolders = new Set<string>();
  private hideReviewed = false;
  /** The sidebar tab: the changed files, every file of the head commit, or the comments. */
  private tab: "changes" | "all" | "comments" = "changes";
  private lastRenderedTab: "changes" | "all" | "comments" | null = null;
  private lastScrolledPath: string | null = null;
  private readonly sidebarScroll = new Map<"changes" | "all" | "comments", { top: number; left: number }[]>();
  private showResolved = true;
  private expanded = false;
  private readonly diffState: DiffViewState = newDiffViewState();
  private resizeObserver: ResizeObserver | null = null;
  /** The changed block the navigation buttons last moved to, or -1. */
  private changeIndex = -1;
  /** Pinned beside the diff, sliding in from the edge on hover, or hidden. */
  private sidebarMode: SidebarMode = readSidebar().mode;
  private sidebarWidth = readSidebar().width;
  /** True while the pointer is over the auto-hide sidebar, so a redraw keeps it out. */
  private sidebarPeek = false;
  /** Text size and line wrapping of the diff, kept for the next review. */
  private diffPrefs = readDiffPrefs();
  private saved: boolean;
  private readonly onFocus = () => void this.reloadIfChanged();
  private file: FileView | null = null;
  private selectedPath: string | null = null;
  private selection: { start: number; end: number } | null = null;
  private composing = false;
  private editing: { threadId: string; commentId: string } | null = null;
  private loadError: string | null = null;
  private readonly ctx: EditContext;

  constructor(
    private readonly root: HTMLElement,
    review: Review,
    readOnly: boolean,
    private readonly options: ReviewViewOptions
  ) {
    this.review = review;
    this.readOnly = readOnly;
    this.saved = options.saved ?? true;
    this.ctx = { now: () => new Date(), author: options.author || "?" };
    this.root.classList.add("reviewView");
    this.root.addEventListener("click", (e) => this.onClick(e));
    this.root.addEventListener("change", (e) => this.onChange(e));
    this.root.addEventListener("keydown", (e) => this.onKeyDown(e));
    this.root.addEventListener("mousedown", (e) => this.startSidebarResize(e));
    this.root.addEventListener("mouseover", (e) => this.trackSidebarPeek(e.target));
    this.root.addEventListener("mouseleave", () => this.trackSidebarPeek(null));
    // An agent may have closed threads in the file meanwhile (see AGENTS.md in the review folder).
    window.addEventListener("focus", this.onFocus);
    this.render();
    void this.load();
  }

  /** The review as shown now, after any edits. */
  public current(): Review {
    return this.review;
  }

  /** Replaces the shown review, for a host that reloaded it. */
  public replace(review: Review, readOnly: boolean): void {
    this.review = review;
    this.readOnly = readOnly;
    this.render();
  }

  public dispose(): void {
    window.removeEventListener("focus", this.onFocus);
    this.resizeObserver?.disconnect();
    this.root.classList.remove("reviewView");
    this.root.innerHTML = "";
  }

  private async load(): Promise<void> {
    try {
      this.changes = await client.changedFiles(this.options.repo, this.review.target.base, this.review.target.head);
      const first = this.changes[0];
      if (first !== undefined) await this.openFile(pathOf(first));
    } catch (error) {
      this.loadError = String(error instanceof Error ? error.message : error);
    }
    this.render();
  }

  private async openFile(path: string): Promise<void> {
    this.selectedPath = path;
    this.revealFolders(path);
    this.changeIndex = -1;
    this.selection = null;
    this.diffState.expanded.clear();
    this.composing = false;
    const change = this.changes.find((c) => pathOf(c) === path);
    const { base, head } = this.review.target;
    const [oldText, newText] = await Promise.all([
      change === undefined || change.type === "A" ? Promise.resolve(null) : client.fileAt(this.options.repo, base, change.oldFilePath),
      change?.type === "D" ? Promise.resolve(null) : client.fileAt(this.options.repo, head, path)
    ]);
    const newLines = newText === null ? [] : splitLines(newText);
    const oldLines = change === undefined ? newLines : oldText === null ? [] : splitLines(oldText);
    const rows = lineDiff(oldLines, newLines);
    this.file = { path, rows, changed: changedNewLines(rows), newLines, oldLines, noNewSide: newText === null };
    this.render();
  }

  private async ensureAllFiles(): Promise<void> {
    if (this.allFiles !== null) return;
    try {
      this.allFiles = await client.filesAt(this.options.repo, this.review.target.head);
    } catch (error) {
      this.allFiles = [];
      showErrorDialog(l10n.reviewUnableToLoad, String(error), null);
    }
  }

  /* Editing */

  private edit(change: (review: Review) => Review): void {
    if (this.readOnly) return;
    this.review = change(this.review);
    this.render();
    // A review without comments is not kept: the first comment stores it and
    // removing the last one deletes it.
    const empty = this.review.threads.length === 0;
    if (empty && !this.saved) return;
    const write = empty ? client.deleteReview(this.options.repo, this.review.id) : client.saveReview(this.options.repo, this.review);
    this.saved = !empty;
    void write
      .then(() => this.options.onSaved?.(this.review))
      .catch((error) => showErrorDialog(l10n.reviewUnableToSave, String(error), null));
  }

  private addComment(body: string): void {
    const file = this.file;
    const selection = this.selection;
    if (file === null || selection === null || body.trim() === "") return;
    const outsideDiff = !rangeTouches(file.changed, selection.start, selection.end);
    this.composing = false;
    this.selection = null;
    this.edit((review) =>
      addThread(
        review,
        {
          file: file.path,
          startLine: selection.start,
          endLine: selection.end,
          anchorText: captureAnchor(file.newLines, selection.start, selection.end),
          outsideDiff,
          body: body.trim()
        },
        this.ctx
      )
    );
  }

  /* Events */

  private onClick(e: MouseEvent): void {
    const target = e.target as HTMLElement;
    const diffClick = handleDiffViewClick(e, this.diffState);
    if (diffClick === "redraw") {
      this.render();
      return;
    }
    if (diffClick !== null) {
      const line = diffClick.line;
      this.selection =
        diffClick.extend && this.selection !== null
          ? { start: Math.min(this.selection.start, line), end: Math.max(this.selection.end, line) }
          : { start: line, end: line };
      this.composing = true;
      this.render();
      return;
    }
    const folder = target.closest<HTMLElement>(".gitFolder");
    if (folder !== null) {
      const path = decodeURIComponent(folder.dataset.folderpath ?? "");
      if (!this.closedFolders.delete(path)) {
        this.closedFolders.add(path);
      }
      this.render();
      return;
    }
    const layoutSwitch = target.closest<HTMLElement>(".ncdLayoutSwitch[data-layout]");
    if (layoutSwitch !== null) {
      this.layout = layoutSwitch.dataset.layout === "list" ? "list" : "tree";
      this.render();
      return;
    }
    const action = target.closest<HTMLElement>("[data-action]");
    const fileRow = target.closest<HTMLElement>(".gitFile[data-path]");
    if (action === null && fileRow !== null) {
      void this.openFile(fileRow.dataset.path!);
      return;
    }
    if (action === null) return;
    const data = action.dataset;
    switch (data.action) {
      case "back":
        this.options.onBack();
        break;
      case "reviews":
        this.options.onShowReviews(action);
        break;
      case "tab":
        this.tab = data.tab === "all" ? "all" : data.tab === "comments" ? "comments" : "changes";
        if (this.tab === "all") void this.ensureAllFiles().then(() => this.render());
        this.render();
        break;
      case "hideReviewed":
        this.hideReviewed = !this.hideReviewed;
        this.render();
        break;
      case "toggleReviewed": {
        const path = data.path!;
        const reviewed = !this.review.reviewedFiles.includes(path);
        this.edit((review) => setFileReviewed(review, path, reviewed, this.ctx));
        break;
      }
      case "sidebar":
        this.sidebarMode = nextPanelMode(this.sidebarMode);
        saveSidebar(this.sidebarMode, this.sidebarWidth);
        this.render();
        break;
      case "prevChange":
      case "nextChange":
        this.moveToChange(data.action === "nextChange" ? 1 : -1);
        break;
      case "cancelCompose":
        this.composing = false;
        this.selection = null;
        this.render();
        break;
      case "saveCompose":
        this.addComment(this.textOf("[data-role=compose]"));
        break;
      case "diffMode":
        this.diffState.mode = data.mode === "sideBySide" ? "sideBySide" : "unified";
        this.render();
        break;
      case "zoomIn":
      case "zoomOut":
        this.diffPrefs.scale = clampScale(this.diffPrefs.scale + (data.action === "zoomIn" ? SCALE_STEP : -SCALE_STEP));
        saveDiffPrefs(this.diffPrefs);
        this.render();
        break;
      case "wrap":
        this.diffPrefs.wrap = !this.diffPrefs.wrap;
        saveDiffPrefs(this.diffPrefs);
        this.render();
        break;
      case "expand":
        this.expanded = !this.expanded;
        this.diffState.expanded.clear();
        this.render();
        break;
      case "reply": {
        const body = this.textOf(`[data-reply="${data.thread}"]`);
        if (body.trim() !== "") this.edit((review) => reply(review, data.thread!, body.trim(), this.ctx));
        break;
      }
      case "resolve":
        this.edit((review) => setThreadStatus(review, data.thread!, "resolved", this.ctx));
        break;
      case "reopen":
        this.edit((review) => setThreadStatus(review, data.thread!, "open", this.ctx));
        break;
      case "deleteThread":
        showConfirmationDialog(l10n.reviewDeleteThreadConfirm, () => this.edit((review) => deleteThread(review, data.thread!, this.ctx)), null);
        break;
      case "editComment":
        this.editing = { threadId: data.thread!, commentId: data.comment! };
        this.render();
        break;
      case "saveEdit": {
        const body = this.textOf("[data-role=edit]");
        const editing = this.editing;
        this.editing = null;
        if (editing !== null && body.trim() !== "") {
          this.edit((review) => editComment(review, editing.threadId, editing.commentId, body.trim(), this.ctx));
        } else {
          this.render();
        }
        break;
      }
      case "cancelEdit":
        this.editing = null;
        this.render();
        break;
      case "deleteComment":
        this.edit((review) => deleteComment(review, data.thread!, data.comment!, this.ctx));
        break;
      case "jump": {
        const thread = this.review.threads.find((t) => t.id === data.thread);
        if (thread !== undefined) {
          this.expanded = this.expanded || thread.outsideDiff;
          void this.openFile(thread.file).then(() => this.scrollToThread(thread.id));
        }
        break;
      }
      case "showResolved":
        this.showResolved = !this.showResolved;
        this.render();
        break;
      case "export":
        // The page closes any open menu on a click that reaches the document.
        e.stopPropagation();
        this.showExportMenu(e, action);
        break;
    }
  }

  private onChange(e: Event): void {
    const target = e.target as HTMLInputElement | HTMLSelectElement;
    if (target.dataset.role === "verdict") {
      this.edit((review) => setVerdict(review, target.value as ReviewVerdict, this.ctx));
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      if (target.dataset.role === "compose") this.addComment((target as HTMLTextAreaElement).value);
      else if (target.dataset.reply !== undefined) this.root.querySelector<HTMLElement>(`[data-action=reply][data-thread="${target.dataset.reply}"]`)?.click();
      e.preventDefault();
    } else if (e.key === "Escape" && this.composing) {
      this.composing = false;
      this.render();
    }
  }

  private showExportMenu(e: MouseEvent, source: HTMLElement): void {
    const repo = this.options.repo;
    const written = (path: string) => showErrorDialog(l10n.reviewExported, escapeHtml(path), null);
    const failed = (error: unknown) => showErrorDialog(l10n.reviewUnableToExport, String(error), null);
    showContextMenu(
      e,
      [
        {
          title: escapeHtml(l10n.reviewExportMarkdown),
          onClick: () => void client.exportFile(repo, "review-" + this.review.id + ".md", renderMarkdown(this.review)).then(written, failed)
        },
        {
          title: escapeHtml(l10n.reviewExportAgentTodo),
          onClick: () => void client.exportFile(repo, AGENT_TODO_FILE, renderAgentTodo(this.review)).then(written, failed)
        }
      ],
      source
    );
  }

  private textOf(selector: string): string {
    return this.live<HTMLTextAreaElement | HTMLInputElement>(selector)?.value ?? "";
  }

  /**
   * The first match outside the side-by-side ghosts: the old pane holds an
   * invisible copy of every comment card, textareas included, which comes
   * first in the document.
   */
  private live<T extends HTMLElement>(selector: string): T | undefined {
    return Array.from(this.root.querySelectorAll<T>(selector)).find((el) => el.closest(".diffAnnotationGhost") === null);
  }

  private scrollToThread(threadId: string): void {
    this.root.querySelector(`[data-thread-id="${threadId}"]`)?.scrollIntoView({ block: "center" });
  }

  /**
   * Moves to the previous or next changed block and marks it, with its
   * position shown beside the buttons. The whole diff scrolls vertically, in
   * Split mode too (its panes only scroll sideways), and positions are
   * measured against it, however the blocks are nested.
   */
  private moveToChange(delta: -1 | 1): void {
    const scroller = this.root.querySelector<HTMLElement>(".reviewDiff");
    const blocks = this.changedBlocks();
    if (scroller === null || blocks.length === 0) return;
    this.changeIndex = Math.max(0, Math.min(blocks.length - 1, this.changeIndex + delta));
    this.markCurrentChange();
    const origin = scroller.getBoundingClientRect().top;
    scroller.scrollTop += blocks[this.changeIndex].getBoundingClientRect().top - origin - 24;
  }

  private changedBlocks(): HTMLElement[] {
    // In Split mode the old pane carries the block marks.
    return Array.from(this.root.querySelectorAll<HTMLElement>(".reviewDiff .diffChangedBlock"));
  }

  /** Marks every row of the current block, in both panes in Split mode, and updates the counter. */
  private markCurrentChange(): void {
    const blocks = this.changedBlocks();
    const counter = this.root.querySelector(".diffChangeCounter");
    if (counter !== null) {
      counter.textContent = blocks.length === 0 ? "" : (this.changeIndex < 0 ? "–" : this.changeIndex + 1) + " / " + blocks.length;
    }
    this.root.querySelectorAll(".diffCurrentChange").forEach((row) => row.classList.remove("diffCurrentChange"));
    const start = blocks[this.changeIndex];
    if (start === undefined) return;
    const parent = start.parentElement!;
    const siblings = Array.from(parent.children);
    const twin = parent.classList.contains("diffSbsPaneOld") ? parent.parentElement!.querySelector(".diffSbsPaneNew") : null;
    for (let i = siblings.indexOf(start); i < siblings.length; i++) {
      const row = siblings[i];
      if (row.classList.contains("diffAnnotation")) continue;
      const changed = row.classList.contains("diffChanged") || row.classList.contains("diffSbsPlaceholder");
      if (!changed || (i > siblings.indexOf(start) && row.classList.contains("diffChangedBlock"))) break;
      row.classList.add("diffCurrentChange");
      twin?.children[i]?.classList.add("diffCurrentChange");
    }
  }

  /** Reloads the review when its file changed outside this view, unless the reader is typing. */
  private async reloadIfChanged(): Promise<void> {
    if (this.composing || this.editing !== null || this.root.querySelector("textarea:focus") !== null) return;
    try {
      const found = (await client.listReviews(this.options.repo)).find((r) => (r.ok ? r.review.id : r.id) === this.review.id);
      if (found?.ok && found.review.updatedAt !== this.review.updatedAt) {
        this.review = found.review;
        this.readOnly = found.readOnly;
        this.render();
        this.options.onSaved?.(this.review);
      }
    } catch {
      // The review stays as shown; the next save reports any store problem.
    }
  }

  /** Drags the sidebar's edge; the width is kept for the next review. */
  private startSidebarResize(e: MouseEvent): void {
    if (!(e.target as HTMLElement).classList.contains("reviewSidebarResize")) return;
    e.preventDefault();
    const left = this.root.querySelector<HTMLElement>(".reviewBody")!.getBoundingClientRect().left;
    const onMove = (move: MouseEvent) => {
      this.sidebarWidth = Math.max(180, Math.min(700, move.clientX - left));
      this.root.style.setProperty("--review-sidebar-width", this.sidebarWidth + "px");
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      saveSidebar(this.sidebarMode, this.sidebarWidth);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }

  /**
   * Comment cards sit between code rows, which are as wide as the longest
   * line. Each scroller publishes its visible width, and the cards (sticky at
   * its left edge) take that width, so they stay in view when the code is
   * scrolled sideways.
   */
  private fitAnnotations(diff: HTMLElement): void {
    const publish = () => {
      for (const scroller of [diff, ...Array.from(diff.querySelectorAll<HTMLElement>(".diffSbsPane"))]) {
        scroller.style.setProperty("--diff-visible-width", scroller.clientWidth + "px");
      }
    };
    publish();
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver(() => {
      publish();
      this.alignWrappedRows(diff);
    });
    this.resizeObserver.observe(diff);
  }

  /**
   * Side by side, each pane wraps its own lines, so a wrapped line would push
   * its side out of step with the other. Each pair of rows takes the taller
   * one's height.
   */
  private alignWrappedRows(diff: HTMLElement): void {
    if (this.diffPrefs.wrap) hangWrappedLines(diff);
    const panes = Array.from(diff.querySelectorAll<HTMLElement>(".diffSbsPane"));
    if (panes.length !== 2) return;
    const [left, right] = panes.map((pane) => Array.from(pane.children) as HTMLElement[]);
    for (const row of [...left, ...right]) row.style.minHeight = "";
    if (!this.diffPrefs.wrap) return;
    const heights = left.map((row, i) => Math.max(row.offsetHeight, right[i]?.offsetHeight ?? 0));
    heights.forEach((height, i) => {
      left[i].style.minHeight = height + "px";
      if (right[i] !== undefined) right[i].style.minHeight = height + "px";
    });
  }

  private trackSidebarPeek(target: EventTarget | null): void {
    const inside = target instanceof Element && target.closest(".reviewSidebar") !== null;
    if (inside === this.sidebarPeek) return;
    this.sidebarPeek = inside;
    this.root.querySelector(".reviewBody")?.classList.toggle("peek", inside);
  }

  /** Opens the folders above `path`, so the All tab shows the file that is open. */
  private revealFolders(path: string): void {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) this.closedFolders.delete(parts.slice(0, i).join("/"));
  }

  /* Rendering */

  private render(): void {
    const focusedReply = (document.activeElement as HTMLElement | null)?.dataset?.reply;
    const prevDiff = this.root.querySelector<HTMLElement>(".reviewDiff");
    const diffScroll = prevDiff ? { top: prevDiff.scrollTop, left: prevDiff.scrollLeft } : null;
    const prevSbsOld = this.root.querySelector<HTMLElement>(".reviewDiff .diffSbsPaneOld");
    const prevSbsNew = this.root.querySelector<HTMLElement>(".reviewDiff .diffSbsPaneNew");
    const sbsOldScroll = prevSbsOld ? { top: prevSbsOld.scrollTop, left: prevSbsOld.scrollLeft } : null;
    const sbsNewScroll = prevSbsNew ? { top: prevSbsNew.scrollTop, left: prevSbsNew.scrollLeft } : null;
    if (this.lastRenderedTab !== null) {
      const scrollers = this.root.querySelectorAll<HTMLElement>(".reviewSideBody, .reviewSideBody .ncdChangesList");
      if (scrollers.length > 0) {
        this.sidebarScroll.set(
          this.lastRenderedTab,
          Array.from(scrollers, (el) => ({ top: el.scrollTop, left: el.scrollLeft }))
        );
      }
    }
    this.root.innerHTML =
      this.renderHeader() +
      (this.options.banner?.(this.review) ?? "") +
      (this.readOnly ? `<div class="reviewBanner">${escapeHtml(l10n.reviewReadOnly)}</div>` : "") +
      `<div class="reviewBody sidebar-${this.sidebarMode}${this.sidebarPeek ? " peek" : ""}">${this.sidebarMode === "hidden" ? "" : this.renderSidebar()}${this.renderFile()}</div>`;
    this.root.style.setProperty("--review-sidebar-width", this.sidebarWidth + "px");
    this.options.bindBanner?.(this.root, this.review);
    const diff = this.root.querySelector<HTMLElement>(".reviewDiff");
    if (diff !== null) {
      if (diffScroll !== null) {
        diff.scrollTop = diffScroll.top;
        diff.scrollLeft = diffScroll.left;
      }
      const sbsOld = diff.querySelector<HTMLElement>(".diffSbsPaneOld");
      const sbsNew = diff.querySelector<HTMLElement>(".diffSbsPaneNew");
      if (sbsOld !== null && sbsOldScroll !== null) {
        sbsOld.scrollTop = sbsOldScroll.top;
        sbsOld.scrollLeft = sbsOldScroll.left;
      }
      if (sbsNew !== null && sbsNewScroll !== null) {
        sbsNew.scrollTop = sbsNewScroll.top;
        sbsNew.scrollLeft = sbsNewScroll.left;
      }
      syncSideBySidePanes(diff);
      this.fitAnnotations(diff);
      this.alignWrappedRows(diff);
      this.markCurrentChange();
    }
    const savedSidebar = this.sidebarScroll.get(this.tab);
    if (savedSidebar !== undefined) {
      const scrollers = this.root.querySelectorAll<HTMLElement>(".reviewSideBody, .reviewSideBody .ncdChangesList");
      scrollers.forEach((el, i) => {
        const pos = savedSidebar[i];
        if (pos !== undefined) {
          el.scrollTop = pos.top;
          el.scrollLeft = pos.left;
        }
      });
    }
    // Only scroll the selected file into view when selection actually changed,
    // not on folder folds, reviewed toggles, or other in-place redraws.
    if (this.selectedPath !== this.lastScrolledPath) {
      this.root.querySelector(".reviewSidebar .gitFile.selected")?.scrollIntoView({ block: "nearest" });
      this.lastScrolledPath = this.selectedPath;
    }
    this.lastRenderedTab = this.tab;
    const compose = this.live<HTMLTextAreaElement>("[data-role=compose]");
    compose?.focus();
    if (focusedReply !== undefined) this.live<HTMLElement>(`[data-reply="${focusedReply}"]`)?.focus();
    this.live<HTMLTextAreaElement>("[data-role=edit]")?.focus();
  }

  /** The bar above everything, in the main window's diff header style. */
  private renderHeader(): string {
    const { target, verdict } = this.review;
    const reviewed = this.review.reviewedFiles.filter((p) => this.changes.some((c) => pathOf(c) === p)).length;
    const total = this.changes.length;
    const head = target.branch ?? target.headLabel ?? short(target.head);
    const title =
      target.kind === "commit"
        ? escapeHtml(l10n.reviewKindCommit) + " <code>" + short(target.head) + "</code>"
        : `<b>${escapeHtml(head)}</b> <span class="reviewDim">←</span> ${escapeHtml(target.baseLabel ?? short(target.base))}`;
    const verdicts: ReviewVerdict[] = ["inProgress", "changesRequested", "approved"];
    return (
      '<div class="diffHeader reviewHeader">' +
      `<button class="reviewIconText" data-action="back" title="${escapeHtml(l10n.reviewBack)}">${toolbarIcons.arrowLeft}${escapeHtml(l10n.reviewBack)}</button>` +
      `<button class="reviewIconText" data-action="reviews" aria-haspopup="menu" aria-expanded="false" title="${escapeHtml(l10n.reviewsGoTo)}">${toolbarIcons.review}<span class="reviewWideOnly">${escapeHtml(l10n.reviewsTitle)}</span>${toolbarIcons.chevronDown}</button>` +
      `<button class="${this.sidebarMode === "pinned" ? "active" : ""}" data-action="sidebar" title="${escapeHtml(sidebarTitle(this.sidebarMode))}">${SIDEBAR_ICONS[this.sidebarMode]}</button>` +
      `<span class="reviewTitle" title="${escapeHtml((target.diff === "merge" ? l10n.reviewMergeDiff : l10n.reviewFullDiff) + " · " + short(target.base) + ".." + short(target.head))}">${title}</span>` +
      '<span class="reviewSpacer"></span>' +
      `<span class="reviewDim reviewWideOnly">${reviewed}/${total} ${escapeHtml(l10n.reviewFilesReviewed)}</span>` +
      `<select class="reviewSelect" data-role="verdict" title="${escapeHtml(l10n.reviewVerdict)}" ${this.readOnly ? "disabled" : ""}>` +
      verdicts.map((v) => `<option value="${v}" ${v === verdict ? "selected" : ""}>${escapeHtml(verdictText(v))}</option>`).join("") +
      "</select>" +
      `<button class="reviewIconText" data-action="export">${escapeHtml(l10n.reviewExport)}${toolbarIcons.chevronDown}</button>` +
      "</div>"
    );
  }

  /**
   * The one sidebar: a tab bar over one of three cards -- the changed files,
   * every file of the head commit with the changed ones marked, and the
   * comments. Each uses the main window's file card and rows.
   */
  private renderSidebar(): string {
    const open = this.review.threads.filter((t) => t.status === "open").length;
    const bar = renderTabBarHtml({
      className: "reviewTabs",
      items: [
        { id: "changes", icon: toolbarIcons.changedFiles, label: l10n.reviewChangedFiles, count: null, dataAction: "tab", active: this.tab === "changes" },
        { id: "all", icon: toolbarIcons.folder, label: l10n.reviewAllFiles, count: null, dataAction: "tab", active: this.tab === "all" },
        { id: "comments", icon: toolbarIcons.comment, label: l10n.reviewComments, count: open, dataAction: "tab", active: this.tab === "comments" }
      ]
    });
    const body = this.tab === "all" ? this.renderAllFiles() : this.tab === "comments" ? this.renderComments() : this.renderChangedFiles();
    return `<div class="reviewSidebar">${bar}<div class="reviewSideBody">${body}</div><div class="reviewSidebarResize"></div></div>`;
  }

  /** A file row: the main window's row, plus the comment count and the reviewed toggle. */
  private fileRow(change: GitFileChange, name: string, folder: string | undefined, changed: boolean): string {
    const path = pathOf(change);
    const open = this.review.threads.filter((t) => t.file === path && t.status === "open").length;
    const any = this.review.threads.some((t) => t.file === path);
    const isReviewed = this.review.reviewedFiles.includes(path);
    return renderCommitFileRow(change, name, folder, {
      className:
        "reviewFile" + (changed ? "" : " reviewUnchanged") + (path === this.selectedPath ? " selected" : "") + (isReviewed ? " reviewed" : ""),
      dataPath: path,
      ...(changed ? {} : { status: "" }),
      trailingHtml: any
        ? `<span class="reviewCount ${open > 0 ? "open" : "done"}" title="${escapeHtml(l10n.reviewComments)}">${open > 0 ? open : toolbarIcons.check}</span>`
        : "",
      // The reviewed toggle takes the file icon's place (see .reviewCheck).
      iconOverlayHtml: changed
        ? `<button class="reviewCheck${isReviewed ? " on" : ""}" data-action="toggleReviewed" data-path="${escapeHtml(path)}" title="${escapeHtml(l10n.reviewMarkReviewed)}" ${this.readOnly ? "disabled" : ""}>${toolbarIcons.check}</button>`
        : ""
    });
  }

  /** The main window's tree or list of `files`. */
  private fileList(files: readonly { change: GitFileChange; changed: boolean }[]): string {
    const paths = files.map((f) => pathOf(f.change));
    const leaf = (index: number, name: string, folder?: string) => this.fileRow(files[index].change, name, folder, files[index].changed);
    if (this.layout === "list") return renderFileList(paths, leaf);
    const tree = buildFileTree(paths);
    closeFolders(tree, this.closedFolders);
    return renderFileTree(tree, leaf);
  }

  private renderChangedFiles(): string {
    const reviewed = new Set(this.review.reviewedFiles);
    const changedPaths = new Set(this.changes.map(pathOf));
    const visible = this.changes.filter((c) => !(this.hideReviewed && reviewed.has(pathOf(c))));
    const hideReviewedButton =
      `<button class="ncdLayoutSwitch reviewCardToggle${this.hideReviewed ? " on" : ""}" data-action="hideReviewed" title="${escapeHtml(l10n.reviewHideReviewed)}">${toolbarIcons.check}</button>`;
    const body =
      this.loadError !== null
        ? `<div class="filesPanelPlaceholder">${escapeHtml(this.loadError)}</div>`
        : this.changes.length === 0
          ? `<div class="filesPanelPlaceholder">${escapeHtml(l10n.loading)}</div>`
          : this.fileList(visible.map((change) => ({ change, changed: true })));
    let html = renderFilesCard(l10n.reviewChangedFiles, this.changes.length, sumChanges(this.changes), body, this.layout, hideReviewedButton);
    // Unchanged files that carry comments: still part of what the review asks to change.
    const outside = [...new Set(this.review.threads.map((t) => t.file))].filter((p) => !changedPaths.has(p)).sort();
    if (outside.length > 0) {
      html += `<div class="reviewCardSmall">${renderFilesCard(l10n.reviewAlsoNeedsChanges, outside.length, null, this.fileList(outside.map((p) => ({ change: unchangedFile(p), changed: false }))))}</div>`;
    }
    return html;
  }

  /** Every file of the head commit; a changed file keeps its change, so it reads as in the Changes tab. */
  private renderAllFiles(): string {
    const byPath = new Map(this.changes.map((c) => [pathOf(c), c]));
    const body =
      this.allFiles === null
        ? `<div class="filesPanelPlaceholder">${escapeHtml(l10n.loading)}</div>`
        : this.fileList(
            // A deleted file is not in the head commit's tree, but belongs in the list.
            [...new Set([...this.allFiles, ...byPath.keys()])].map((p) => ({ change: byPath.get(p) ?? unchangedFile(p), changed: byPath.has(p) }))
          );
    // No count: the number of files in the repository tells the reviewer nothing.
    return renderFilesCard(l10n.reviewAllFiles, 0, null, body, this.layout);
  }

  private renderFile(): string {
    const file = this.file;
    if (file === null) {
      return `<div class="reviewDiffPane"><div class="fullDiffMessage">${escapeHtml(l10n.reviewSelectFile)}</div></div>`;
    }
    const isChanged = this.changes.some((c) => pathOf(c) === file.path);
    const reviewed = this.review.reviewedFiles.includes(file.path);
    const threads = this.review.threads.filter((t) => t.file === file.path && (this.showResolved || t.status === "open"));
    const selection = this.selection;
    // The shared diff (`diffView.ts`) draws the lines; the review adds the
    // line picker, the selected range, and the threads after their last line.
    let rows = "";
    for (const thread of threads.filter((t) => t.fileNote)) {
      rows += this.renderThread(thread);
    }
    const commented = new Set<number>();
    for (const thread of threads) {
      if (thread.status === "open" && !thread.fileNote) {
        for (let n = thread.startLine; n <= thread.endLine; n++) {
          commented.add(n);
        }
      }
    }
    this.diffState.compact = isChanged && !this.expanded;
    rows += renderDiffView(
      { path: file.path, oldLines: file.oldLines, newLines: file.newLines, rows: rowsFromLineDiff(file.rows) },
      this.diffState,
      {
        selectable: !this.readOnly,
        selection,
        commented,
        after: (n) =>
          (this.composing && selection !== null && selection.end === n ? this.renderComposer(file, selection) : "") +
          threads
            .filter((t) => !t.fileNote && t.endLine === n)
            .map((t) => this.renderThread(t))
            .join("")
      }
    );
    const change = this.changes.find((c) => pathOf(c) === file.path);
    const modeButton = (mode: "unified" | "sideBySide", label: string) =>
      `<button class="${this.diffState.mode === mode ? "active" : ""}" data-action="diffMode" data-mode="${mode}">${escapeHtml(label)}</button>`;
    // The main window's diff header: name, line totals, then the controls.
    const header =
      '<div class="diffHeader">' +
      `<span class="diffFilename" title="${escapeHtml(file.path)}">${escapeHtml(file.path)}</span>` +
      (isChanged ? "" : `<span class="reviewTag">${escapeHtml(l10n.reviewUnchangedFile)}</span>`) +
      (typeof change?.additions !== "number" || typeof change.deletions !== "number"
        ? ""
        : `<span class="diffStats"><span class="changesFileAdd">+${change.additions}</span><span class="changesFileDel">&minus;${change.deletions}</span></span>`) +
      '<span class="diffControls">' +
      modeButton("unified", l10n.diffUnified) +
      modeButton("sideBySide", l10n.diffSideBySide) +
      (isChanged
        ? `<button class="${this.expanded ? "" : "active"}" data-action="expand" title="${escapeHtml(this.expanded ? l10n.reviewShowChanges : l10n.reviewShowWholeFile)}">${escapeHtml(l10n.diffCompact)}</button>` +
          `<button data-action="prevChange" title="${escapeHtml(l10n.diffPreviousChange)}">${toolbarIcons.chevronUp}</button>` +
          '<span class="diffChangeCounter"></span>' +
          `<button data-action="nextChange" title="${escapeHtml(l10n.diffNextChange)}">${toolbarIcons.chevronDown}</button>`
        : "") +
      `<button data-action="zoomOut" title="${escapeHtml(l10n.reviewTextSmaller)}" ${this.diffPrefs.scale <= MIN_SCALE ? "disabled" : ""}>${toolbarIcons.zoomOut}</button>` +
      `<button data-action="zoomIn" title="${escapeHtml(l10n.reviewTextLarger)}" ${this.diffPrefs.scale >= MAX_SCALE ? "disabled" : ""}>${toolbarIcons.zoomIn}</button>` +
      `<button class="${this.diffPrefs.wrap ? "active" : ""}" data-action="wrap" title="${escapeHtml(l10n.reviewWrapLines)}">${toolbarIcons.wrap}</button>` +
      (isChanged && !this.readOnly
        ? `<button class="${reviewed ? "active" : ""}" data-action="toggleReviewed" data-path="${escapeHtml(file.path)}">${toolbarIcons.check}${escapeHtml(l10n.reviewReviewed)}</button>`
        : "") +
      "</span></div>";
    const body = file.noNewSide && file.rows.length === 0 ? `<div class="reviewEmpty">${escapeHtml(l10n.reviewNoContent)}</div>` : rows;
    return `<div class="reviewDiffPane">${header}<div class="diffContent reviewDiff${this.diffPrefs.wrap ? " wrap" : ""}" style="--review-diff-scale: ${this.diffPrefs.scale}">${body}</div></div>`;
  }

  private renderComposer(file: FileView, selection: { start: number; end: number }): string {
    const outside = !rangeTouches(file.changed, selection.start, selection.end);
    return (
      '<div class="reviewThread composing">' +
      `<div class="reviewThreadHead"><code>${lineText(selection.start, selection.end)}</code>${outside ? `<span class="reviewTag">${escapeHtml(l10n.reviewOutsideDiff)}</span>` : ""}</div>` +
      `<textarea data-role="compose" rows="3" placeholder="${escapeHtml(l10n.reviewCommentPlaceholder)}"></textarea>` +
      '<div class="reviewThreadActions">' +
      `<button class="reviewButton" data-action="cancelCompose">${escapeHtml(l10n.reviewCancel)}</button>` +
      `<button class="reviewButton primary" data-action="saveCompose">${escapeHtml(l10n.reviewAddComment)}</button>` +
      "</div></div>"
    );
  }

  private renderThread(thread: ReviewThread): string {
    const resolved = thread.status === "resolved";
    const carried = thread.carriedFrom;
    const comments = thread.comments
      .map((comment) => {
        if (this.editing?.threadId === thread.id && this.editing.commentId === comment.id) {
          return (
            `<div class="reviewComment"><textarea data-role="edit" rows="3">${escapeHtml(comment.body)}</textarea>` +
            `<div class="reviewThreadActions"><button class="reviewButton" data-action="cancelEdit">${escapeHtml(l10n.reviewCancel)}</button>` +
            `<button class="reviewButton primary" data-action="saveEdit">${escapeHtml(l10n.reviewSave)}</button></div></div>`
          );
        }
        const own = comment.author === this.ctx.author && !this.readOnly;
        return (
          '<div class="reviewComment">' +
          `<span class="reviewAuthor">${escapeHtml(comment.author)}</span>` +
          `<span class="reviewTime">${escapeHtml(new Date(comment.editedAt ?? comment.createdAt).toLocaleString(widgetSettings().locale))}${comment.editedAt ? " · " + escapeHtml(l10n.reviewEdited) : ""}</span>` +
          (own
            ? `<span class="reviewCommentActions"><button data-action="editComment" data-thread="${thread.id}" data-comment="${comment.id}">${escapeHtml(l10n.reviewEdit)}</button>` +
              `<button data-action="deleteComment" data-thread="${thread.id}" data-comment="${comment.id}">${escapeHtml(l10n.reviewDelete)}</button></span>`
            : "") +
          `<div class="reviewCommentBody">${escapeHtml(comment.body)}</div></div>`
        );
      })
      .join("");
    const actions = this.readOnly
      ? ""
      : `<button class="reviewButton" data-action="${resolved ? "reopen" : "resolve"}" data-thread="${thread.id}">${escapeHtml(resolved ? l10n.reviewReopen : l10n.reviewResolve)}</button>` +
        `<button class="reviewButton" data-action="deleteThread" data-thread="${thread.id}" title="${escapeHtml(l10n.reviewDeleteThread)}">🗑</button>`;
    const replyBox =
      resolved || this.readOnly
        ? ""
        : `<div class="reviewReply"><textarea data-reply="${thread.id}" rows="1" placeholder="${escapeHtml(l10n.reviewReplyPlaceholder)}"></textarea>` +
          `<button class="reviewButton" data-action="reply" data-thread="${thread.id}">${escapeHtml(l10n.reviewReply)}</button></div>`;
    return (
      `<div class="reviewThread ${resolved ? "resolved" : ""} ${carried?.bucket === "codeChanged" ? "changed" : ""}" data-thread-id="${thread.id}">` +
      '<div class="reviewThreadHead">' +
      `<code>${thread.fileNote ? escapeHtml(l10n.reviewFileNote) : lineText(thread.startLine, thread.endLine)}</code>` +
      `<span class="reviewState ${resolved ? "done" : "open"}">${escapeHtml(resolved ? l10n.reviewResolved : l10n.reviewOpen)}</span>` +
      (thread.outsideDiff ? `<span class="reviewTag">${escapeHtml(l10n.reviewOutsideDiff)}</span>` : "") +
      (carried?.bucket === "codeChanged" ? `<span class="reviewTag warn">${escapeHtml(l10n.reviewCodeChanged)}</span>` : "") +
      '<span class="reviewSpacer"></span>' +
      actions +
      "</div>" +
      (carried?.bucket === "codeChanged" && !resolved
        ? `<pre class="reviewAnchor" title="${escapeHtml(l10n.reviewOriginalLines)}">${escapeHtml(thread.anchorText.join("\n"))}</pre>`
        : "") +
      (resolved ? `<div class="reviewComment reviewCommentBody">${escapeHtml(thread.comments[0]?.body ?? "")}</div>` : comments + replyBox) +
      "</div>"
    );
  }

  /** The Comments tab: every thread in one card, grouped by file, each a small card. */
  private renderComments(): string {
    const threads = this.review.threads.filter((t) => this.showResolved || t.status === "open");
    const open = this.review.threads.filter((t) => t.status === "open").length;
    const byFile = new Map<string, ReviewThread[]>();
    for (const thread of threads) byFile.set(thread.file, [...(byFile.get(thread.file) ?? []), thread]);
    let html = "";
    for (const [file, list] of [...byFile.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      html += `<div class="reviewCommentFile" title="${escapeHtml(file)}">${escapeHtml(baseName(file))}</div>`;
      for (const thread of list.sort((a, b) => a.startLine - b.startLine)) {
        html +=
          `<div class="ncdCard reviewCommentItem ${thread.status}${thread.file === this.selectedPath ? " current" : ""}" data-action="jump" data-thread="${thread.id}">` +
          `<div class="reviewCommentItemHead"><span class="reviewLoc">${thread.fileNote ? escapeHtml(l10n.reviewFileNote) : lineText(thread.startLine, thread.endLine)}</span>` +
          `<span class="reviewState ${thread.status === "open" ? "open" : "done"}">${escapeHtml(thread.status === "open" ? l10n.reviewOpen : l10n.reviewResolved)}</span></div>` +
          `<div class="reviewCommentText">${escapeHtml(thread.comments[0]?.body ?? "")}</div></div>`;
      }
    }
    const toggle = `<button class="ncdLayoutSwitch reviewCardToggle${this.showResolved ? " on" : ""}" data-action="showResolved" title="${escapeHtml(l10n.reviewShowResolved)}">${toolbarIcons.check}</button>`;
    const body = html === "" ? `<div class="filesPanelPlaceholder">${escapeHtml(l10n.reviewNoComments)}</div>` : `<div class="reviewCommentList">${html}</div>`;
    return renderFilesCard(l10n.reviewComments, open, null, body, undefined, toggle);
  }
}

export function verdictText(verdict: ReviewVerdict): string {
  return verdict === "approved" ? l10n.reviewApproved : verdict === "changesRequested" ? l10n.reviewChangesRequested : l10n.reviewInProgress;
}

function pathOf(change: GitFileChange): string {
  return change.type === "D" ? change.oldFilePath : change.newFilePath;
}


function rangeTouches(lines: Set<number>, start: number, end: number): boolean {
  for (let line = start; line <= end; line++) if (lines.has(line)) return true;
  return false;
}

function lineText(start: number, end: number): string {
  return start === end ? "L" + start : "L" + start + "–" + end;
}

function short(hash: string): string {
  return hash.slice(0, 8);
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Marks the folders the reader closed, so a redraw keeps them closed. */
function closeFolders(folder: GitFolder, closed: ReadonlySet<string>): void {
  for (const entry of Object.values(folder.contents)) {
    if (entry.type === "folder") {
      entry.open = !closed.has(entry.folderPath);
      closeFolders(entry, closed);
    }
  }
}

/** A file the review did not change, in the shape the main window's rows take. */
function unchangedFile(path: string): GitFileChange {
  return { oldFilePath: path, newFilePath: path, type: "M", additions: null, deletions: null };
}

type SidebarMode = PanelMode;

/** Each mode draws the panel as it is now: rail shown, rail on demand, no rail. */
const SIDEBAR_ICONS: Record<SidebarMode, string> = {
  pinned: toolbarIcons.sidebar,
  auto: toolbarIcons.sidebarAuto,
  hidden: toolbarIcons.sidebarHidden
};

const SIDEBAR_KEY = "commits.reviewSidebar";

/** The sidebar's mode and width, kept for the next review in this page. */
function readSidebar(): { mode: SidebarMode; width: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(SIDEBAR_KEY) ?? "{}") as { mode?: string; width?: number };
    const mode = isPanelMode(saved.mode) ? saved.mode : "pinned";
    return { mode, width: typeof saved.width === "number" ? saved.width : 340 };
  } catch {
    return { mode: "pinned", width: 340 };
  }
}

function saveSidebar(mode: SidebarMode, width: number): void {
  try {
    localStorage.setItem(SIDEBAR_KEY, JSON.stringify({ mode, width }));
  } catch {
    // A page without storage starts pinned next time.
  }
}

/** The button's title: what the sidebar does now, and what a click does. */
function sidebarTitle(mode: SidebarMode): string {
  return mode === "pinned" ? l10n.reviewSidebarPinned : mode === "auto" ? l10n.reviewSidebarAuto : l10n.reviewSidebarHidden;
}
