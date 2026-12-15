/**
 * Follow-up reviews (UC-REV-10, ADR-018). A branch review is a snapshot; once
 * the branch moves on, the reviewer starts a follow-up at the new head. Each
 * open thread is sorted once -- still applies, code changed, file gone -- and
 * the reviewer keeps or drops the last two kinds. The previous review closes
 * as followed up and stays readable through the review chain.
 */
import type { CarryOverBucket, Review, ReviewTarget } from "@an-dr/commits-core-protocol/review";
import { splitLines } from "@an-dr/commits-core-review/anchor";
import { closeReview } from "@an-dr/commits-core-review/edit";
import {
  createFollowUp,
  sortForFollowUp,
  type CarryOverDecision,
  type CarryOverItem
} from "@an-dr/commits-core-review/followUp";
import { isOutdated, reviewChain } from "@an-dr/commits-core-review/state";
import { hideDialog, showDialog, showErrorDialog } from "@an-dr/commits-core-ui-widgets/dialog";
import * as client from "@an-dr/commits-core-ui-widgets/review/reviewClient";
import { escapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";

import { authorOf, openReview, type OpenReviewOptions } from "./reviewHost";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

/** What the follow-up flow reads from the page that hosts it. */
export interface FollowUpSource {
  repo(): string | null;
  /** The branch's current head, or null when it is gone or unknown. */
  headOf(branch: string): string | null;
  reviews(): readonly Review[];
  /** Opens another review, such as the previous one in the chain. */
  open(review: Review): void;
}

export class FollowUpFlow {
  constructor(private readonly source: FollowUpSource) {}

  /**
   * Sorts the open threads of `previous` against the branch's current head,
   * asks the reviewer what to carry over, and creates the follow-up.
   */
  public async start(previous: Review, done: (created: Review) => void): Promise<void> {
    const repo = this.source.repo();
    const branch = previous.target.branch;
    const head = branch === undefined ? null : this.source.headOf(branch);
    if (repo === null || head === null) {
      return;
    }
    try {
      const target = await this.targetAt(repo, previous, head);
      const files = await this.filesAt(repo, previous, head);
      const fileAtNewHead = (path: string) => files.get(path) ?? null;
      const items = sortForFollowUp(previous, fileAtNewHead);
      this.askCarryOver(
        previous,
        items,
        (decisions) =>
          void this.create(repo, previous, target, items, decisions, fileAtNewHead).then(done)
      );
    } catch (error) {
      showErrorDialog(
        l10n.reviewUnableToStart,
        escapeHtml(String(error instanceof Error ? error.message : error)),
        null
      );
    }
  }

  /** The previous review's target moved to `head`; a merge diff takes the merge base anew. */
  private async targetAt(repo: string, previous: Review, head: string): Promise<ReviewTarget> {
    const { target } = previous;
    const baseTip =
      target.baseLabel === undefined ? null : await client.resolveRef(repo, target.baseLabel);
    if (baseTip === null) {
      return { ...target, head };
    }
    const base =
      target.diff === "merge"
        ? ((await client.mergeBase(repo, baseTip, head)) ?? baseTip)
        : baseTip;
    return { ...target, base, head };
  }

  /** The lines, at the new head, of every file an open thread is on; null for a file that is gone. */
  private async filesAt(
    repo: string,
    previous: Review,
    head: string
  ): Promise<Map<string, string[] | null>> {
    const paths = [
      ...new Set(previous.threads.filter((t) => t.status === "open").map((t) => t.file))
    ];
    const contents = await Promise.all(paths.map((path) => client.fileAt(repo, head, path)));
    return new Map(
      paths.map((path, i) => [path, contents[i] === null ? null : splitLines(contents[i]!)])
    );
  }

  private askCarryOver(
    previous: Review,
    items: readonly CarryOverItem[],
    decided: (decisions: Record<string, CarryOverDecision>) => void
  ): void {
    const group = (bucket: CarryOverBucket, title: string, choice: boolean) => {
      const inBucket = items.filter((item) => item.bucket === bucket);
      if (inBucket.length === 0) {
        return "";
      }
      return (
        `<div class="reviewCarryGroup">${escapeHtml(title)} (${inBucket.length})</div>` +
        inBucket
          .map(
            (item) =>
              '<div class="reviewCarryItem">' +
              `<code>${escapeHtml(item.thread.file)}:${item.thread.startLine}</code>` +
              `<span class="reviewCarryText" title="${escapeHtml(item.thread.comments[0]?.body ?? "")}">${escapeHtml(item.thread.comments[0]?.body ?? "")}</span>` +
              (choice
                ? `<select data-carry="${item.thread.id}"><option value="keep">${escapeHtml(l10n.reviewKeep)}</option><option value="drop">${escapeHtml(l10n.reviewDrop)}</option></select>`
                : "") +
              "</div>"
          )
          .join("")
      );
    };
    const branch = previous.target.branch ?? "";
    const body =
      items.length === 0
        ? `<p>${escapeHtml(l10n.reviewNothingToCarry)}</p>`
        : '<div class="reviewCarryList">' +
          group("stillApplies", l10n.reviewStillApplies, false) +
          group("codeChanged", l10n.reviewCodeChanged, true) +
          group("fileGone", l10n.reviewFileGone, true) +
          "</div>";
    showDialog(
      `<b>${escapeHtml(l10n.reviewFollowUpTitle.replace("{0}", branch))}</b>` +
        `<p class="reviewDialogNote">${escapeHtml(l10n.reviewFollowUpNote)}</p>` +
        body,
      escapeHtml(l10n.reviewStartFollowUp),
      escapeHtml(l10n.dialogCancel),
      () => {
        const decisions: Record<string, CarryOverDecision> = {};
        document
          .querySelectorAll<HTMLSelectElement>("#dialog select[data-carry]")
          .forEach((select) => {
            decisions[select.dataset.carry!] = select.value === "drop" ? "drop" : "keep";
          });
        hideDialog();
        decided(decisions);
      },
      null
    );
  }

  private async create(
    repo: string,
    previous: Review,
    target: ReviewTarget,
    items: readonly CarryOverItem[],
    decisions: Record<string, CarryOverDecision>,
    fileAtNewHead: (path: string) => readonly string[] | null
  ): Promise<Review> {
    const ctx = { now: () => new Date(), author: await authorOf(repo) };
    const created = createFollowUp(previous, target, items, decisions, fileAtNewHead, ctx);
    await client.saveReview(repo, created);
    await client.saveReview(repo, closeReview(previous, "followedUp", ctx));
    return created;
  }

  /**
   * The banner above a review: the branch moved on (with the follow-up
   * button), or where the review sits in its chain of follow-ups.
   */
  public decorate(done: (created: Review) => void): NonNullable<OpenReviewOptions["decorate"]> {
    return {
      banner: (review) => this.banner(review),
      bindBanner: (root, review) => {
        root.querySelectorAll<HTMLElement>("[data-followup]").forEach((button) =>
          button.addEventListener("click", () => {
            const action = button.dataset.followup;
            if (action === "start") {
              void this.start(review, done);
            }
            const other = this.source.reviews().find((r) => r.id === button.dataset.id);
            if (action === "open" && other !== undefined) {
              this.source.open(other);
            }
          })
        );
      }
    };
  }

  private banner(review: Review): string {
    const branch = review.target.branch;
    const head = branch === undefined ? null : this.source.headOf(branch);
    let html = "";
    if (isOutdated(review, { head, mergedIntoBase: false })) {
      html +=
        '<div class="reviewBanner">↻ ' +
        escapeHtml(
          l10n.reviewMovedOn
            .replace("{0}", branch ?? "")
            .replace("{1}", review.target.head.slice(0, 8))
            .replace("{2}", head!.slice(0, 8))
        ) +
        '<span class="reviewSpacer"></span>' +
        `<button class="reviewButton primary" data-followup="start">${escapeHtml(l10n.reviewStartFollowUp)}…</button></div>`;
    }
    const chain = reviewChain(review, this.source.reviews());
    if (chain.length > 1) {
      const position = chain.findIndex((r) => r.id === review.id);
      const links = chain
        .map((r, i) =>
          r.id === review.id
            ? `<b>${i + 1}</b>`
            : `<button class="reviewButton" data-followup="open" data-id="${r.id}" title="${escapeHtml(new Date(r.createdAt).toLocaleString(viewState.locale))}">${i + 1}</button>`
        )
        .join(" ");
      const carried = review.threads.filter((t) => t.carriedFrom !== undefined).length;
      html +=
        '<div class="reviewBanner info">' +
        escapeHtml(
          l10n.reviewChain.replace("{0}", String(position + 1)).replace("{1}", String(chain.length))
        ) +
        ` ${links}` +
        (carried > 0
          ? ` <span class="reviewDim">· ${escapeHtml(l10n.reviewCarriedCount.replace("{0}", String(carried)))}</span>`
          : "") +
        "</div>";
    }
    return html;
  }
}

/**
 * The follow-up banner for the VS Code review tab, which has no graph: branch
 * heads and the other reviews are read once when the tab opens, and a new or
 * previous review opens in a tab of its own.
 */
export async function followUpForSurface(repo: string): Promise<OpenReviewOptions["decorate"]> {
  const [heads, parsed] = await Promise.all([client.branchHeads(repo), client.listReviews(repo)]);
  const reviews = parsed.flatMap((result) => (result.ok ? [result.review] : []));
  const openTab = (review: Review) =>
    void openReview(repo, review, false, { onChanged: () => undefined });
  const flow = new FollowUpFlow({
    repo: () => repo,
    headOf: (branch) => heads[branch] ?? null,
    reviews: () => reviews,
    open: openTab
  });
  return flow.decorate(openTab);
}
