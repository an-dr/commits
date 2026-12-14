/**
 * Reviews as the graph sees them (UC-REV-02, -03, -08, -09, -11): starting a
 * review from a branch, a commit or two commits, the Reviews list, the chips
 * that mark reviewed branches and commits, the range highlight, and closing
 * reviews whose branch was merged or deleted.
 *
 * Nothing here runs while `experimentalReviews` is off.
 */
import type { Review, ReviewDiffKind, ReviewTarget } from "@an-dr/commits-core-protocol/review";
import { closeReview, createReview, reopenReview } from "@an-dr/commits-core-review/edit";
import {
  autoCloseReason,
  chipsByHead,
  isOutdated,
  reviewByBranch,
  type BranchFacts
} from "@an-dr/commits-core-review/state";
import {
  hideDialog,
  showConfirmationDialog,
  showDialog,
  showErrorDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import { Dropdown } from "@an-dr/commits-core-ui-widgets/dropdown";
import * as client from "@an-dr/commits-core-ui-widgets/review/reviewClient";
import { verdictText } from "@an-dr/commits-core-ui-widgets/review/reviewView";
import { escapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";

import { FollowUpFlow } from "./followUp";
import { authorOf, isInPageReviewOpen, openReview } from "./reviewHost";

const ELLIPSIS = "…";

type ListFilter = "open" | "closed" | "all";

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
  private reviews: Review[] = [];
  private readOnly = new Set<string>();
  private unreadable: { id: string; error: string }[] = [];
  private heads: { [branch: string]: string } = {};
  private highlighted: Set<string> | null = null;
  private rangeCache = new Map<string, Promise<string[]>>();
  private observer: MutationObserver | null = null;
  private loadedRepo: string | null = null;
  private listRoot: HTMLElement | null = null;
  private listFilter: ListFilter = "open";
  private readonly followUp: FollowUpFlow;

  constructor(
    private readonly source: ReviewGraphSource,
    private readonly onCountChanged: () => void
  ) {
    this.followUp = new FollowUpFlow({
      repo: () => this.source.repo(),
      headOf: (branch) => this.headOf(branch),
      reviews: () => this.reviews,
      open: (review) => void this.open(review)
    });
  }

  public enabled(): boolean {
    return viewState.experimentalReviews === true;
  }

  public openCount(): number {
    return this.reviews.filter((review) => review.closed === undefined).length;
  }

  public all(): readonly Review[] {
    return this.reviews;
  }

  public headOf(branch: string): string | null {
    return this.heads[branch] ?? null;
  }

  /** Rereads the reviews and branch heads, closes reviews whose branch is gone, and redraws the marks. */
  public async refresh(): Promise<void> {
    const repo = this.source.repo();
    if (!this.enabled() || repo === null) {
      this.reviews = [];
      this.decorate();
      return;
    }
    if (repo !== this.loadedRepo) {
      this.rangeCache.clear();
      this.loadedRepo = repo;
    }
    try {
      const [parsed, heads] = await Promise.all([
        client.listReviews(repo),
        client.branchHeads(repo)
      ]);
      this.heads = heads;
      this.reviews = [];
      this.readOnly.clear();
      this.unreadable = [];
      for (const result of parsed) {
        if (result.ok) {
          this.reviews.push(result.review);
          if (result.readOnly) {
            this.readOnly.add(result.review.id);
          }
        } else {
          this.unreadable.push({ id: result.id, error: result.error });
        }
      }
      await this.closeFinishedReviews(repo);
    } catch {
      // A repository the host cannot read shows no review marks; the graph reports its own errors.
      this.reviews = [];
    }
    this.observe();
    this.decorate();
    this.renderList();
    this.onCountChanged();
  }

  private async closeFinishedReviews(repo: string): Promise<void> {
    const ctx = { now: () => new Date(), author: "" };
    for (const review of this.reviews) {
      if (
        review.closed !== undefined ||
        review.target.kind !== "branch" ||
        this.readOnly.has(review.id)
      ) {
        continue;
      }
      const facts = await this.branchFacts(repo, review);
      const reason = autoCloseReason(review, facts);
      if (reason === null) {
        continue;
      }
      const closed = closeReview(review, reason, ctx);
      await client.saveReview(repo, closed).catch(() => undefined);
      Object.assign(review, closed);
    }
  }

  private async branchFacts(repo: string, review: Review): Promise<BranchFacts | undefined> {
    const branch = review.target.branch;
    if (branch === undefined) {
      return undefined;
    }
    const head = this.heads[branch] ?? null;
    // Merged means the reviewed head is in the base branch; checked only once
    // the branch moved or vanished, which is when a merge can have happened.
    const base = review.target.baseLabel;
    const mergedIntoBase =
      head !== review.target.head && base !== undefined && this.heads[base] !== undefined
        ? await client.isAncestor(repo, review.target.head, base).catch(() => false)
        : false;
    return { head, mergedIntoBase };
  }

  public branchFactsSync(review: Review): BranchFacts | undefined {
    const branch = review.target.branch;
    return branch === undefined
      ? undefined
      : { head: this.heads[branch] ?? null, mergedIntoBase: false };
  }

  /* Entry points */

  /** Menu entries for a local branch in the graph or the branch panel. */
  public branchMenuItems(branch: string): ContextMenuElement[] {
    if (!this.enabled()) {
      return [];
    }
    const existing = reviewByBranch(this.reviews).get(branch);
    const items: ContextMenuElement[] = [null];
    if (existing !== undefined) {
      const outdated = isOutdated(existing, this.branchFactsSync(existing));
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
    if (!this.enabled()) {
      return [];
    }
    const items: ContextMenuElement[] = [null];
    const existing = chipsByHead(this.reviews).get(hash);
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
    const existing = this.reviews.find(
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
      target.branch === undefined ? undefined : reviewByBranch(this.reviews).get(target.branch);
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
    await this.open(this.reviews.find((r) => r.id === review.id) ?? review);
  }

  public async open(review: Review, saved = true): Promise<void> {
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    this.closeList();
    await openReview(repo, review, this.readOnly.has(review.id), {
      saved,
      onChanged: () => void this.refresh(),
      decorate: this.followUp.decorate((created) => void this.afterCreate(created))
    });
  }

  /* Reviews list */

  public showList(): void {
    if (this.listRoot !== null) {
      return;
    }
    this.listRoot = document.createElement("div");
    this.listRoot.className = "reviewView reviewList";
    document.body.appendChild(this.listRoot);
    this.listRoot.addEventListener("click", (e) => this.onListClick(e));
    this.listRoot.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.closeList();
      }
    });
    this.renderList();
  }

  public closeList(): void {
    this.listRoot?.remove();
    this.listRoot = null;
    this.clearHighlight();
  }

  private renderList(): void {
    if (this.listRoot === null) {
      return;
    }
    const shown = this.reviews
      .filter((r) =>
        this.listFilter === "open"
          ? r.closed === undefined
          : this.listFilter === "closed"
            ? r.closed !== undefined
            : true
      )
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const count = (filter: ListFilter) =>
      this.reviews.filter((r) =>
        filter === "open"
          ? r.closed === undefined
          : filter === "closed"
            ? r.closed !== undefined
            : true
      ).length;
    const rows = shown
      .map((review) => {
        const open = review.threads.filter((t) => t.status === "open").length;
        const outdated = isOutdated(review, this.branchFactsSync(review));
        const state =
          review.closed !== undefined
            ? `<span class="reviewTag">${escapeHtml(l10n.reviewClosed)}: ${escapeHtml(closeReasonText(review.closed.reason))}</span>`
            : `<span class="reviewChip ${review.verdict}">${escapeHtml(verdictText(review.verdict))}</span>`;
        const actions =
          review.closed !== undefined
            ? `<button class="reviewButton" data-list="reopen" data-id="${review.id}">${escapeHtml(l10n.reviewReopen)}</button>`
            : `<button class="reviewButton" data-list="close" data-id="${review.id}">${escapeHtml(l10n.reviewClose)}</button>`;
        return (
          `<tr data-review="${review.id}">` +
          `<td>${targetHtml(review)}</td>` +
          `<td>${escapeHtml(kindText(review))}</td>` +
          `<td>${state}${this.readOnly.has(review.id) ? ` <span class="reviewTag">${escapeHtml(l10n.reviewReadOnlyShort)}</span>` : ""}</td>` +
          `<td>${open > 0 ? `<span class="reviewCount open">${open}</span>` : ""} <span class="reviewDim">${review.threads.length - open} ${escapeHtml(l10n.reviewResolved)}</span></td>` +
          `<td>${review.reviewedFiles.length}</td>` +
          `<td>${outdated ? `<span class="reviewTag warn">↻ ${escapeHtml(l10n.reviewOutdated)}</span>` : ""}${review.previousReviewId ? ` <span class="reviewTag">${escapeHtml(l10n.reviewFollowUpTag)}</span>` : ""}</td>` +
          `<td class="reviewDim">${escapeHtml(new Date(review.updatedAt).toLocaleString(viewState.locale))}</td>` +
          `<td class="reviewRowActions"><button class="reviewButton primary" data-list="open" data-id="${review.id}">${escapeHtml(l10n.reviewOpenAction)}</button>${actions}` +
          `<button class="reviewButton" data-list="delete" data-id="${review.id}" title="${escapeHtml(l10n.reviewDelete)}">🗑</button></td>` +
          "</tr>"
        );
      })
      .join("");
    const filters = (["open", "closed", "all"] as const)
      .map(
        (f) =>
          `<button class="${this.listFilter === f ? "on" : ""}" data-list="filter" data-filter="${f}">${escapeHtml(filterText(f))} (${count(f)})</button>`
      )
      .join("");
    this.listRoot.innerHTML =
      '<div class="reviewHeader">' +
      `<button class="reviewButton" data-list="back">← ${escapeHtml(l10n.reviewBack)}</button>` +
      `<span class="reviewTitle"><b>${escapeHtml(l10n.reviewsTitle)}</b></span>` +
      '<span class="reviewSpacer"></span>' +
      `<span class="reviewSegmented inline">${filters}</span>` +
      "</div>" +
      '<div class="reviewListBody">' +
      (rows === ""
        ? `<div class="reviewEmpty">${escapeHtml(l10n.reviewListEmpty)}</div>`
        : `<table class="reviewTable"><tr><th>${escapeHtml(l10n.reviewTarget)}</th><th>${escapeHtml(l10n.reviewKind)}</th><th>${escapeHtml(l10n.reviewVerdict)}</th><th>${escapeHtml(l10n.reviewComments)}</th><th>${escapeHtml(l10n.reviewReviewed)}</th><th></th><th>${escapeHtml(l10n.reviewUpdated)}</th><th></th></tr>${rows}</table>`) +
      (this.unreadable.length > 0
        ? `<div class="reviewEmpty">${escapeHtml(l10n.reviewUnreadable)}: ${this.unreadable.map((u) => `<code>${escapeHtml(u.id)}</code> (${escapeHtml(u.error)})`).join(", ")}</div>`
        : "") +
      `<p class="reviewDim reviewListNote">${escapeHtml(l10n.reviewStorageNote)}</p>` +
      "</div>";
  }

  private onListClick(e: MouseEvent): void {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-list]");
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-review]");
    const repo = this.source.repo();
    if (repo === null) {
      return;
    }
    const review = this.reviews.find((r) => r.id === (button?.dataset.id ?? row?.dataset.review));
    const ctx = { now: () => new Date(), author: "" };
    switch (button?.dataset.list) {
      case "back":
        this.closeList();
        return;
      case "filter":
        this.listFilter = button.dataset.filter as ListFilter;
        this.renderList();
        return;
      case "close":
        if (review !== undefined) {
          void client
            .saveReview(repo, closeReview(review, "manual", ctx))
            .then(() => this.refresh());
        }
        return;
      case "reopen":
        if (review !== undefined) {
          void client.saveReview(repo, reopenReview(review, ctx)).then(() => this.refresh());
        }
        return;
      case "delete":
        if (review !== undefined) {
          showConfirmationDialog(
            escapeHtml(l10n.reviewDeleteConfirm),
            () => void client.deleteReview(repo, review.id).then(() => this.refresh()),
            null
          );
        }
        return;
    }
    if (review !== undefined) {
      void this.open(review);
    }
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
    if (!this.enabled()) {
      return;
    }
    const byHead = chipsByHead(this.reviews);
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
      for (const [branch, review] of reviewByBranch(this.reviews)) {
        const item = panel.querySelector<HTMLElement>(
          `.branchPanelItem[data-value="${CSS.escape(branch)}"] .branchPanelItemName`
        );
        item?.after(this.chip(review));
      }
    }
  }

  private chip(review: Review): HTMLElement {
    const open = review.threads.filter((t) => t.status === "open").length;
    const outdated = isOutdated(review, this.branchFactsSync(review));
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

function targetHtml(review: Review): string {
  const { target } = review;
  if (target.kind === "commit") {
    return `<code>${target.head.slice(0, 8)}</code>`;
  }
  const head = target.branch ?? target.headLabel;
  return (
    (head === undefined
      ? `<code>${target.head.slice(0, 8)}</code>`
      : `<b>${escapeHtml(head)}</b>`) +
    ` <span class="reviewDim">← ${escapeHtml(target.baseLabel ?? target.base.slice(0, 8))}</span>`
  );
}

function kindText(review: Review): string {
  return review.target.kind === "branch"
    ? l10n.reviewKindBranch
    : review.target.kind === "range"
      ? l10n.reviewKindRange
      : l10n.reviewKindCommit;
}

function filterText(filter: "open" | "closed" | "all"): string {
  return filter === "open"
    ? l10n.reviewFilterOpen
    : filter === "closed"
      ? l10n.reviewFilterClosed
      : l10n.reviewFilterAll;
}

function closeReasonText(reason: NonNullable<Review["closed"]>["reason"]): string {
  switch (reason) {
    case "branchMerged":
      return l10n.reviewClosedMerged;
    case "branchDeleted":
      return l10n.reviewClosedDeleted;
    case "followedUp":
      return l10n.reviewClosedFollowedUp;
    default:
      return l10n.reviewClosedManual;
  }
}
