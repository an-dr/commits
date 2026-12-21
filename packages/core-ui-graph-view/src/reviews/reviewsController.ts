/**
 * Reviews as the graph sees them (UC-REV-02, -03, -08, -09, -11): starting a
 * review from a branch, a commit or two commits, the Reviews list, the chips
 * that mark reviewed branches and commits, the range highlight, and closing
 * reviews whose branch was merged or deleted.
 */
import type { Review, ReviewDiffKind, ReviewTarget } from "@an-dr/commits-core-protocol/review";
import { closeReview, createReview, reopenReview } from "@an-dr/commits-core-review/edit";
import { chipsByHead, reviewByBranch } from "@an-dr/commits-core-review/state";
import {
  hideDialog,
  showDialog,
  showErrorDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import { Dropdown } from "@an-dr/commits-core-ui-widgets/dropdown";
import { RepositoryReviews } from "@an-dr/commits-core-ui-widgets/review/repositoryReviews";
import * as client from "@an-dr/commits-core-ui-widgets/review/reviewClient";
import { ReviewStatus } from "@an-dr/commits-core-ui-widgets/review/reviewStatus";
import { describeReview } from "@an-dr/commits-core-ui-widgets/review/reviewSummary";
import { verdictText } from "@an-dr/commits-core-ui-widgets/review/reviewView";
import { escapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";

import { FollowUpFlow } from "./followUp";
import {
  authorOf,
  closeInPageReview,
  isInPageReviewOpen,
  openReview,
  openReviewId
} from "./reviewHost";
import { ReviewList } from "./reviewList";
import type { ContextMenuElement } from "@an-dr/commits-core-ui-widgets/webviewTypes";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

const ELLIPSIS = "…";

/** What the controller reads from the graph view. */
export interface ReviewGraphSource {
  repo(): string | null;
  /** Local branch names. */
  localBranches(): string[];
  tags(): string[];
  /** The first parent of a loaded commit, or null. */
  parentOf(hash: string): string | null;
  /** The table and branch-panel elements to decorate. */
  tableElement(): HTMLElement | null;
  branchPanelElement(): HTMLElement | null;
}

export class ReviewsController {
  private readonly stored = new RepositoryReviews();
  private highlighted: Set<string> | null = null;
  private rangeCache = new Map<string, Promise<string[]>>();
  private observer: MutationObserver | null = null;
  private loadedRepo: string | null = null;
  private readonly followUp: FollowUpFlow;

  private readonly status: ReviewStatus;
  private readonly list: ReviewList;

  constructor(private readonly source: ReviewGraphSource) {
    this.status = new ReviewStatus(document.getElementById("reviewStatus")!, {
      describe: (review) => describeReview(review, this.stored.isOutdated(review)),
      isOpen: (review) => review.id === openReviewId(),
      open: (review) => void this.open(review),
      showAll: () => this.list.show(),
      removeAll: () => void this.removeAll()
    });
    const ctx = { now: () => new Date(), author: "" };
    const save = (review: Review) =>
      this.change(review, (repo) => client.saveReview(repo, review));
    this.list = new ReviewList(
      () => ({
        reviews: this.stored.reviews,
        unreadable: this.stored.unreadable,
        isOutdated: (review) => this.stored.isOutdated(review),
        isReadOnly: (review) => this.stored.isReadOnly(review)
      }),
      {
        open: (review) => void this.open(review),
        close: (review) => save(closeReview(review, "manual", ctx)),
        reopen: (review) => save(reopenReview(review, ctx)),
        delete: (review) =>
          this.change(review, (repo) => client.deleteReview(repo, review.id))
      }
    );
    this.followUp = new FollowUpFlow({
      repo: () => this.source.repo(),
      headOf: (branch) => this.headOf(branch),
      reviews: () => this.stored.reviews,
      open: (review) => void this.open(review)
    });
  }

  /** Deletes every writable review in the current repository and refreshes the pill and marks. */
  private async removeAll(): Promise<void> {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    try {
      await this.stored.deleteAllWritable(repo);
    } catch (error) {
      showErrorDialog(
        l10n.reviewsRemoveAll,
        error instanceof Error ? error.message : String(error),
        null
      );
    } finally {
      await this.refresh();
    }
  }

  public all(): readonly Review[] {
    return this.stored.reviews;
  }

  public headOf(branch: string): string | null {
    return this.stored.headOf(branch);
  }

  /** Rereads the reviews and branch heads, closes reviews whose branch is gone, and redraws the marks. */
  public async refresh(): Promise<void> {
    const repo = this.source.repo();
    if (repo !== this.loadedRepo) {
      this.rangeCache.clear();
      this.loadedRepo = repo;
    }
    if (!(await this.stored.load(repo))) {
      return;
    }
    this.observe();
    this.decorate();
    this.list.render();
    this.status.render(this.stored.reviews, this.stored.unreadable.length > 0, this.stored.writableCount());
  }

  /** Opens the review with this id, for a reader who picked it outside the page. */
  public async show(id: string): Promise<void> {
    if (this.stored.find(id) === undefined) {
      await this.refresh();
    }
    const review = this.stored.find(id);
    if (review !== undefined) {
      await this.open(review);
    }
  }

  /** Shows the window with all reviews. */
  public showAll(): void {
    this.list.show();
  }

  public closeList(): void {
    this.list.close(true);
  }

  /* Entry points */

  /** Menu entries for a local branch in the graph or the branch panel. */
  public branchMenuItems(branch: string): ContextMenuElement[] {
    const existing = reviewByBranch(this.stored.reviews).get(branch);
    const items: ContextMenuElement[] = [null];
    if (existing !== undefined) {
      const outdated = this.stored.isOutdated(existing);
      items.push({
        title: escapeHtml(outdated ? l10n.reviewOpenOutdated : l10n.reviewOpenExisting),
        onClick: () => this.open(existing)
      });
      if (outdated) {
        items.push({
          title: escapeHtml(l10n.reviewStartFollowUp) + ELLIPSIS,
          onClick: () =>
            void this.followUp.start(existing, (created) => void this.afterCreate(created))
        });
        return items;
      }
    }
    items.push({
      title: escapeHtml(l10n.reviewStartBranch) + ELLIPSIS,
      onClick: () => this.startBranchReview(branch)
    });
    return items;
  }

  /** Menu entries for a commit row; with two rows selected, the range between them. */
  public commitMenuItems(hash: string, selected: readonly string[]): ContextMenuElement[] {
    const items: ContextMenuElement[] = [null];
    const existing = chipsByHead(this.stored.reviews).get(hash);
    if (existing !== undefined) {
      items.push({
        title: escapeHtml(l10n.reviewOpenExisting),
        onClick: () => this.open(existing)
      });
    }
    if (selected.length === 2 && selected.includes(hash)) {
      items.push({
        title: escapeHtml(l10n.reviewStartRange),
        onClick: () => void this.startRangeReview(selected[0], selected[1])
      });
    }
    items.push({
      title: escapeHtml(l10n.reviewStartCommit),
      onClick: () => void this.startCommitReview(hash)
    });
    return items;
  }

  public startBranchReview(branch: string): void {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    const bases = [
      ...this.source.localBranches().filter((b) => b !== branch),
      ...this.source.tags()
    ];
    const suggested =
      ["main", "master", "develop", "trunk"].find((b) => bases.includes(b)) ?? bases[0] ?? "";
    // The app's own filterable dropdown, as in the repository selector, and
    // the Review view's segmented toggle: a native select fits neither long
    // branch names nor a long branch list.
    showDialog(
      '<div class="reviewStartDialog">' +
        `<div class="reviewStartTitle">${l10n.reviewStartBranchTitle.replace("{0}", "<b>" + escapeHtml(branch) + "</b>")}</div>` +
        `<label>${escapeHtml(l10n.reviewBase)}</label><div id="reviewBaseSelect" class="dropdown"></div>` +
        `<label>${escapeHtml(l10n.reviewDiff)}</label>` +
        '<div class="reviewSegmented" id="reviewDiffToggle">' +
        `<button data-diff="merge" class="on" title="${escapeHtml(l10n.reviewMergeDiffLong)}">${escapeHtml(l10n.reviewMergeDiffShort)}</button>` +
        `<button data-diff="full" title="${escapeHtml(l10n.reviewFullDiffLong)}">${escapeHtml(l10n.reviewFullDiffShort)}</button>` +
        "</div>" +
        `<div class="reviewStartHint">${escapeHtml(l10n.reviewSnapshotNote)}</div>` +
        "</div>",
      escapeHtml(l10n.reviewStart),
      escapeHtml(l10n.dialogCancel),
      () => {
        hideDialog();
        void this.createBranchReview(repo, branch, base, diff);
      },
      null
    );
    let base = suggested;
    let diff: ReviewDiffKind = "merge";
    document.getElementById("dialog")!.classList.add("reviewStart");
    const dropdown = new Dropdown("reviewBaseSelect", false, l10n.reviewBase, (value) => {
      base = value;
    });
    dropdown.setOptions(
      bases.map((b) => ({ name: b, value: b })),
      suggested
    );
    const toggle = document.getElementById("reviewDiffToggle")!;
    toggle.addEventListener("click", (e) => {
      const button = (e.target as HTMLElement).closest<HTMLElement>("[data-diff]");
      if (button === null) {
        return;
      }
      diff = button.dataset.diff as ReviewDiffKind;
      toggle.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === button));
    });
  }

  private async createBranchReview(
    repo: string,
    branch: string,
    baseRef: string,
    diff: ReviewDiffKind
  ): Promise<void> {
    try {
      const head = await client.resolveRef(repo, branch);
      const baseTip = await client.resolveRef(repo, baseRef);
      if (head === null || baseTip === null) {
        throw new Error(l10n.reviewUnresolvable);
      }
      const base =
        diff === "merge" ? ((await client.mergeBase(repo, baseTip, head)) ?? baseTip) : baseTip;
      await this.createAndOpen(repo, {
        kind: "branch",
        base,
        head,
        branch,
        baseLabel: baseRef,
        headLabel: branch,
        diff
      });
    } catch (error) {
      showErrorDialog(
        l10n.reviewUnableToStart,
        String(error instanceof Error ? error.message : error),
        null
      );
    }
  }

  public async startCommitReview(hash: string): Promise<void> {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    const parent =
      this.source.parentOf(hash) ?? (await client.resolveRef(repo, hash + "~1").catch(() => null));
    if (parent === null) {
      showErrorDialog(l10n.reviewUnableToStart, escapeHtml(l10n.reviewRootCommit), null);
      return;
    }
    await this.createAndOpen(repo, { kind: "commit", base: parent, head: hash, diff: "full" });
  }

  /** Reviews the changes between two commits; the older one, by ancestry, is the base. */
  public async startRangeReview(a: string, b: string): Promise<void> {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    const aFirst = await client.isAncestor(repo, a, b).catch(() => false);
    const [base, head] = aFirst ? [a, b] : [b, a];
    await this.createAndOpen(repo, { kind: "range", base, head, diff: "full" });
  }

  private async createAndOpen(repo: string, target: ReviewTarget): Promise<void> {
    const existing = this.stored.reviews.find(
      (r) =>
        r.closed === undefined &&
        r.target.base === target.base &&
        r.target.head === target.head &&
        r.target.diff === target.diff
    );
    if (existing !== undefined) {
      this.open(existing);
      return;
    }
    // A branch keeps one open review: a moved branch gets a follow-up, not a second review.
    const sameBranch =
      target.branch === undefined ? undefined : reviewByBranch(this.stored.reviews).get(target.branch);
    if (sameBranch !== undefined) {
      if (sameBranch.target.head === target.head) {
        await this.open(sameBranch);
      } else {
        await this.followUp.start(sameBranch, (created) => void this.afterCreate(created));
      }
      return;
    }
    // Opened unsaved: the review is stored with its first comment.
    const review = createReview(target, { now: () => new Date(), author: await authorOf(repo) });
    await this.open(review, false);
  }

  private async afterCreate(review: Review): Promise<void> {
    await this.refresh();
    await this.open(this.stored.find(review.id) ?? review);
  }

  public async open(review: Review, saved = true): Promise<void> {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    if (review.id === openReviewId()) {
      this.list.close();
      return;
    }
    this.list.close(true);
    await openReview(repo, review, this.stored.isReadOnly(review), {
      saved,
      onShowReviews: (anchor) => this.status.toggleMenu(anchor),
      onChanged: () => void this.refresh(),
      decorate: this.followUp.decorate((created) => void this.afterCreate(created))
    });
  }

  /* Reviews list */

  /** Stores a change made in the list. */
  private change(review: Review, write: (repo: string) => Promise<unknown>): void {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    // The open view of this review would write its older state over the change.
    if (openReviewId() === review.id) {
      closeInPageReview(true);
    }
    void write(repo).then(() => this.refresh());
  }

  /* Marks in the graph */

  private observe(): void {
    if (this.observer !== null) {
      this.attachObserver();
      return;
    }
    let queued = false;
    this.observer = new MutationObserver(() => {
      if (queued) {
        return;
      }
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        this.decorate();
      });
    });
    this.attachObserver();
  }

  private attachObserver(): void {
    for (const element of [this.source.tableElement(), this.source.branchPanelElement()]) {
      if (element !== null) {
        this.observer?.observe(element, { childList: true, subtree: true });
      }
    }
  }

  /** Puts a chip on each reviewed head commit and reviewed branch, and reapplies the range highlight. */
  public decorate(): void {
    // The chips are DOM changes too: watching them would redraw forever.
    this.observer?.disconnect();
    try {
      this.drawMarks();
    } finally {
      if (this.observer !== null) {
        this.attachObserver();
      }
    }
  }

  private drawMarks(): void {
    const table = this.source.tableElement();
    const panel = this.source.branchPanelElement();
    document.querySelectorAll(".reviewChipMark").forEach((chip) => chip.remove());
    const byHead = chipsByHead(this.stored.reviews);
    if (table !== null) {
      table.querySelectorAll<HTMLElement>("tr.commit[data-hash]").forEach((row) => {
        const review = byHead.get(row.dataset.hash!);
        const description = row.querySelector(".description");
        if (review !== undefined && description !== null) {
          const refs = description.querySelectorAll(".gitRef");
          const chip = this.chip(review);
          if (refs.length > 0) {
            refs[refs.length - 1].after(chip);
          } else {
            description.prepend(chip);
          }
        }
      });
    }
    this.applyHighlight();
    if (panel !== null) {
      for (const [branch, review] of reviewByBranch(this.stored.reviews)) {
        const item = panel.querySelector<HTMLElement>(
          `.branchPanelItem[data-value="${CSS.escape(branch)}"] .branchPanelItemName`
        );
        item?.after(this.chip(review));
      }
    }
  }

  private chip(review: Review): HTMLElement {
    const open = review.threads.filter((t) => t.status === "open").length;
    const outdated = this.stored.isOutdated(review);
    const glyph =
      review.target.kind === "range" ? "⇤ " : review.target.kind === "commit" ? "● " : "";
    const chip = document.createElement("span");
    chip.className = `reviewChip reviewChipMark ${review.verdict}${outdated ? " outdated" : ""}`;
    chip.textContent =
      glyph +
      (open > 0 ? "💬 " + open : review.verdict === "approved" ? "✓" : "💬") +
      (outdated ? " ↻" : "");
    chip.title =
      targetText(review) +
      " · " +
      verdictText(review.verdict) +
      " · " +
      open +
      " " +
      l10n.reviewOpen +
      (outdated ? " · " + l10n.reviewOutdatedHint : "");
    // The row under the chip selects its commit on mouse-down, which redraws
    // the table; the chip keeps both events to itself so its click arrives.
    chip.addEventListener("mousedown", (e) => e.stopPropagation());
    chip.addEventListener("click", (e) => {
      e.stopPropagation();
      void this.open(review);
    });
    chip.addEventListener("mouseenter", () => void this.highlight(review));
    chip.addEventListener("mouseleave", () => this.clearHighlight());
    return chip;
  }

  /** Highlights the commits a review covers, and its base, while it is hovered. */
  private async highlight(review: Review): Promise<void> {
    const repo = this.source.repo();
    if (repo === null || isInPageReviewOpen()) {
      return;
    }
    const key = review.target.base + ".." + review.target.head;
    let range = this.rangeCache.get(key);
    if (range === undefined) {
      range = client.commitsInRange(repo, review.target.base, review.target.head).catch(() => []);
      this.rangeCache.set(key, range);
    }
    this.highlighted = new Set(await range);
    this.applyHighlight();
  }

  /**
   * Marks the highlighted rows by class only. Redrawing the chips here would
   * replace the chip under the pointer, and the click on it would be lost.
   */
  private applyHighlight(): void {
    this.source
      .tableElement()
      ?.querySelectorAll<HTMLElement>("tr.commit[data-hash]")
      .forEach((row) => {
        row.classList.toggle("reviewInRange", this.highlighted?.has(row.dataset.hash!) ?? false);
      });
  }

  private clearHighlight(): void {
    if (this.highlighted === null) {
      return;
    }
    this.highlighted = null;
    this.applyHighlight();
  }
}

function targetText(review: Review): string {
  const { target } = review;
  if (target.kind === "commit") {
    return target.head.slice(0, 8);
  }
  const head = target.branch ?? target.headLabel ?? target.head.slice(0, 8);
  return head + " ← " + (target.baseLabel ?? target.base.slice(0, 8));
}
