/**
 * The review model: what one review file under `.tmp-code-review/reviews/`
 * holds. A review is a snapshot of the changes between two fixed commits
 * (ADR-018); the base and head never change after it is created.
 *
 * The format is versioned. A reader that meets a `schemaVersion` it does not
 * know shows the review read-only and never writes it back.
 */

/** The format version this code reads and writes. */
export const REVIEW_SCHEMA_VERSION = 1;

/** The folder, relative to the repository root, that holds review files. */
export const REVIEW_STORE_DIR = ".tmp-code-review/reviews";

/** What the reviewer created the review from; the commits are fixed either way. */
export type ReviewTargetKind = "branch" | "commit" | "range";

/** Merge diff shows only the head's own changes since the base; full diff compares the two trees. */
export type ReviewDiffKind = "merge" | "full";

export type ReviewVerdict = "inProgress" | "changesRequested" | "approved";

export type ReviewCloseReason = "manual" | "branchMerged" | "branchDeleted" | "followedUp";

export interface ReviewTarget {
  kind: ReviewTargetKind;
  /** Full hash of the base commit. For a single commit, its first parent. */
  base: string;
  /** Full hash of the head commit. */
  head: string;
  /** The reviewed branch, for a branch review: a label, never followed. */
  branch?: string;
  /** The ref the base was chosen by, such as `main` or `v2.2.0`, for display. */
  baseLabel?: string;
  /** The ref the head was chosen by, for display. */
  headLabel?: string;
  diff: ReviewDiffKind;
}

export interface ReviewComment {
  id: string;
  /** Git `user.name` when the comment was written. */
  author: string;
  body: string;
  /** ISO 8601 time. */
  createdAt: string;
  /** ISO 8601 time of the last edit; absent when never edited. */
  editedAt?: string;
}

/** How a follow-up review sorted a thread it carried from the previous review. */
export type CarryOverBucket = "stillApplies" | "codeChanged" | "fileGone";

export interface ReviewThread {
  id: string;
  /** Repository-relative path, with forward slashes, at the review's head. */
  file: string;
  /** First commented line at the head, counted from 1. */
  startLine: number;
  /** Last commented line at the head, counted from 1; equal to `startLine` for one line. */
  endLine: number;
  /**
   * The text of the commented lines when the thread was created. A follow-up
   * review finds the lines again by this text, so it works without the old
   * commits.
   */
  anchorText: string[];
  /** True when the lines are not part of the review's diff. */
  outsideDiff: boolean;
  /** True for a note on the file as a whole, kept after its lines were gone. */
  fileNote?: boolean;
  status: "open" | "resolved";
  /** Set on a thread a follow-up review carried over. */
  carriedFrom?: { reviewId: string; threadId: string; bucket: CarryOverBucket };
  comments: ReviewComment[];
}

export interface Review {
  schemaVersion: number;
  id: string;
  target: ReviewTarget;
  /** ISO 8601 times. */
  createdAt: string;
  updatedAt: string;
  verdict: ReviewVerdict;
  /** Absent while the review is open. */
  closed?: { at: string; reason: ReviewCloseReason };
  /** The review this one follows up, when it is a follow-up review. */
  previousReviewId?: string;
  /** Repository-relative paths the reviewer marked as reviewed. */
  reviewedFiles: string[];
  threads: ReviewThread[];
}

/** One review file as a host lists it: its id and its raw text, parsed by the page. */
export interface StoredReviewFile {
  id: string;
  content: string;
}

/** Why a stored file could not be opened for editing. */
export type ReviewParseResult =
  | { ok: true; review: Review; readOnly: boolean }
  | { ok: false; id: string; error: string };

/**
 * Parses a stored review file. A newer `schemaVersion` parses as read-only, so
 * the page can show it without ever writing back a format it does not know.
 */
export function parseReview(file: StoredReviewFile): ReviewParseResult {
  let value: unknown;
  try {
    value = JSON.parse(file.content);
  } catch (error) {
    return { ok: false, id: file.id, error: "not valid JSON: " + String(error) };
  }
  if (!isRecord(value) || typeof value.schemaVersion !== "number") {
    return { ok: false, id: file.id, error: "missing schemaVersion" };
  }
  if (value.schemaVersion > REVIEW_SCHEMA_VERSION) {
    const review = value as unknown as Review;
    return isReviewShape(value)
      ? { ok: true, review, readOnly: true }
      : { ok: false, id: file.id, error: "unknown schemaVersion " + value.schemaVersion };
  }
  if (!isReviewShape(value)) {
    return { ok: false, id: file.id, error: "not a review" };
  }
  return { ok: true, review: value as unknown as Review, readOnly: false };
}

/** Serialises a review for storage: stable key order from the object, two-space indent. */
export function serializeReview(review: Review): string {
  return JSON.stringify(review, null, 2) + "\n";
}

/** A new review id: sortable by creation time, unique enough for one clone. */
export function newReviewId(now: Date, random: () => number = Math.random): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const suffix = Math.floor(random() * 36 ** 4).toString(36).padStart(4, "0");
  return stamp + "-" + suffix;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isReviewShape(value: Record<string, unknown>): boolean {
  const target = value.target;
  return (
    typeof value.id === "string" &&
    isRecord(target) &&
    typeof target.base === "string" &&
    typeof target.head === "string" &&
    Array.isArray(value.threads) &&
    Array.isArray(value.reviewedFiles)
  );
}
