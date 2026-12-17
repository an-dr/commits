/** How a review is named and summed up wherever reviews are listed. */
import type { Review } from "@an-dr/commits-core-protocol/review";
import { l10n } from "../strings";
import { escapeHtml } from "../utils/html";
import { verdictText } from "./reviewView";

export function unresolvedCount(review: Review): number {
  return review.threads.filter((thread) => thread.status === "open").length;
}

/** Orders the reviews with the most unresolved comments first, then the latest. */
export function byAttention(a: Review, b: Review): number {
  return unresolvedCount(b) - unresolvedCount(a) || (a.updatedAt < b.updatedAt ? 1 : -1);
}

/** The number of unresolved comments, or that all are resolved. */
export function commentsHtml(review: Review): string {
  const unresolved = unresolvedCount(review);
  return unresolved > 0
    ? `<span class="reviewMenuCount open">${escapeHtml(l10n.reviewsUnresolved.replace("{0}", String(unresolved)))}</span>`
    : `<span class="reviewMenuCount">${escapeHtml(l10n.reviewResolved)}</span>`;
}

export function targetHtml(review: Review): string {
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

export function kindText(review: Review): string {
  return review.target.kind === "branch"
    ? l10n.reviewKindBranch
    : review.target.kind === "range"
      ? l10n.reviewKindRange
      : l10n.reviewKindCommit;
}

/** How the menu of reviews names one: `name` is markup, `details` is text. */
export function describeReview(review: Review, outdated: boolean): { name: string; details: string } {
  return {
    name: targetHtml(review),
    details: [kindText(review), verdictText(review.verdict), ...(outdated ? [l10n.reviewOutdated] : [])].join(", ")
  };
}

export function closeReasonText(reason: NonNullable<Review["closed"]>["reason"]): string {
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
