/**
 * Follow-up reviews (ADR-025): when a reviewed branch has moved on, a new
 * review is created at its new head, and each open thread of the previous
 * review is sorted once by comparing its stored line text with the new head.
 */
import type { CarryOverBucket, Review, ReviewTarget, ReviewThread } from "@an-dr/commits-core-protocol/review";
import { locateAnchor } from "./anchor";
import { createReview, type EditContext } from "./edit";

export interface CarryOverItem {
  thread: ReviewThread;
  bucket: CarryOverBucket;
  /** Where the lines are at the new head, for a thread that still applies. */
  newLines?: { startLine: number; endLine: number };
  /** The lines at the thread's old position in the new head, to show next to the old text. */
  currentText?: string[];
}

/**
 * Sorts the open threads of `previous`. `fileAtNewHead` returns a file's lines
 * at the new head, or null when the file no longer exists there.
 */
export function sortForFollowUp(
  previous: Review,
  fileAtNewHead: (path: string) => readonly string[] | null
): CarryOverItem[] {
  return previous.threads
    .filter((thread) => thread.status === "open")
    .map((thread): CarryOverItem => {
      const lines = fileAtNewHead(thread.file);
      if (lines === null) return { thread, bucket: "fileGone" };
      if (thread.fileNote) return { thread, bucket: "stillApplies" };
      const found = locateAnchor(thread.anchorText, lines, thread.startLine);
      if (found !== null) return { thread, bucket: "stillApplies", newLines: found };
      const end = Math.min(lines.length, thread.startLine + Math.max(thread.anchorText.length, 1) - 1);
      return { thread, bucket: "codeChanged", currentText: lines.slice(thread.startLine - 1, end) };
    });
}

/** What the reviewer decided for a thread whose code changed or whose file is gone. */
export type CarryOverDecision = "keep" | "drop";

/**
 * Creates the follow-up review. Threads that still apply are carried to their
 * new lines. Kept threads whose code changed stay at their old line numbers,
 * clamped to the file, with their old text kept for comparison; kept threads
 * of a deleted file become notes on that file. Dropped threads are not
 * carried; the previous review is not changed and still shows them.
 */
export function createFollowUp(
  previous: Review,
  newTarget: ReviewTarget,
  items: readonly CarryOverItem[],
  decisions: Readonly<Record<string, CarryOverDecision>>,
  fileAtNewHead: (path: string) => readonly string[] | null,
  ctx: EditContext
): Review {
  const review = createReview(newTarget, ctx, previous.id);
  const threads: ReviewThread[] = [];
  for (const item of items) {
    const carriedFrom = { reviewId: previous.id, threadId: item.thread.id, bucket: item.bucket };
    if (item.bucket === "stillApplies") {
      const lines = item.newLines ?? { startLine: item.thread.startLine, endLine: item.thread.endLine };
      threads.push({ ...item.thread, ...lines, carriedFrom });
      continue;
    }
    if ((decisions[item.thread.id] ?? "keep") === "drop") continue;
    if (item.bucket === "fileGone") {
      threads.push({ ...item.thread, startLine: 1, endLine: 1, fileNote: true, carriedFrom });
      continue;
    }
    const length = Math.max(1, (fileAtNewHead(item.thread.file) ?? []).length);
    const startLine = Math.min(item.thread.startLine, length);
    const endLine = Math.min(Math.max(item.thread.endLine, startLine), length);
    threads.push({ ...item.thread, startLine, endLine, carriedFrom });
  }
  return { ...review, threads };
}
