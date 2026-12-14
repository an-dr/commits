/**
 * What the graph and the Reviews list show about a review: counts, progress,
 * whether its branch moved on, and whether it should be closed on its own.
 */
import type { Review, ReviewCloseReason, ReviewVerdict } from "@an-dr/commits-core-protocol/review";

/** Facts about a branch review's branch, as the host reports them now. */
export interface BranchFacts {
  /** The branch's current head, or null when the branch no longer exists. */
  head: string | null;
  /** True when the review's head is contained in the base ref (`git merge-base --is-ancestor`). */
  mergedIntoBase: boolean;
}

export interface ReviewSummary {
  id: string;
  open: number;
  resolved: number;
  reviewedFiles: number;
  verdict: ReviewVerdict;
  closed: boolean;
  /** True when a branch review's branch points elsewhere than the review's head. */
  outdated: boolean;
}

export function summarise(review: Review, branch?: BranchFacts): ReviewSummary {
  const open = review.threads.filter((thread) => thread.status === "open").length;
  return {
    id: review.id,
    open,
    resolved: review.threads.length - open,
    reviewedFiles: review.reviewedFiles.length,
    verdict: review.verdict,
    closed: review.closed !== undefined,
    outdated: isOutdated(review, branch)
  };
}

export function isOutdated(review: Review, branch?: BranchFacts): boolean {
  return (
    review.closed === undefined &&
    review.target.kind === "branch" &&
    branch !== undefined &&
    branch.head !== null &&
    branch.head !== review.target.head
  );
}

/**
 * Why an open branch review should close on its own, or null. A merged head
 * closes as merged even when the branch was deleted afterwards, which is the
 * usual order after a pull request.
 */
export function autoCloseReason(review: Review, branch?: BranchFacts): ReviewCloseReason | null {
  if (review.closed !== undefined || review.target.kind !== "branch" || branch === undefined) return null;
  if (branch.mergedIntoBase) return "branchMerged";
  if (branch.head === null) return "branchDeleted";
  return null;
}

/**
 * The open review each head commit carries a chip for. Closed reviews leave no
 * mark; when several open reviews share a head, the most recently updated wins.
 */
export function chipsByHead(reviews: readonly Review[]): Map<string, Review> {
  const chips = new Map<string, Review>();
  for (const review of reviews) {
    if (review.closed !== undefined) continue;
    const current = chips.get(review.target.head);
    if (current === undefined || current.updatedAt < review.updatedAt) chips.set(review.target.head, review);
  }
  return chips;
}

/** The open review of each branch, newest first, for the branch-panel chip. */
export function reviewByBranch(reviews: readonly Review[]): Map<string, Review> {
  const byBranch = new Map<string, Review>();
  for (const review of reviews) {
    const branch = review.target.branch;
    if (review.closed !== undefined || review.target.kind !== "branch" || branch === undefined) continue;
    const current = byBranch.get(branch);
    if (current === undefined || current.createdAt < review.createdAt) byBranch.set(branch, review);
  }
  return byBranch;
}

/** The reviews linked to `review` by follow-ups, oldest first, `review` included. */
export function reviewChain(review: Review, all: readonly Review[]): Review[] {
  const byId = new Map(all.map((item) => [item.id, item]));
  const chain: Review[] = [];
  const seen = new Set<string>();
  for (let item: Review | undefined = review; item !== undefined && !seen.has(item.id); ) {
    seen.add(item.id);
    chain.unshift(item);
    item = item.previousReviewId === undefined ? undefined : byId.get(item.previousReviewId);
  }
  for (let next = all.find((item) => item.previousReviewId === review.id); next !== undefined && !seen.has(next.id); ) {
    seen.add(next.id);
    chain.push(next);
    const id = next.id;
    next = all.find((item) => item.previousReviewId === id);
  }
  return chain;
}
