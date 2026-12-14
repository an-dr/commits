/**
 * Editing a review. Every operation returns a new review and leaves its input
 * untouched, so the view can keep the previous state for undo and compare
 * states to decide whether to save.
 */
import {
  REVIEW_SCHEMA_VERSION,
  newReviewId,
  type Review,
  type ReviewCloseReason,
  type ReviewTarget,
  type ReviewThread,
  type ReviewVerdict
} from "@an-dr/commits-core-protocol/review";

/** Supplies times and ids, so tests can fix them. */
export interface EditContext {
  now: () => Date;
  /** Git `user.name`, recorded on every comment. */
  author: string;
  newId?: () => string;
}

export function createReview(target: ReviewTarget, ctx: EditContext, previousReviewId?: string): Review {
  const now = ctx.now();
  const at = now.toISOString();
  return {
    schemaVersion: REVIEW_SCHEMA_VERSION,
    id: newReviewId(now),
    target,
    createdAt: at,
    updatedAt: at,
    verdict: "inProgress",
    ...(previousReviewId === undefined ? {} : { previousReviewId }),
    reviewedFiles: [],
    threads: []
  };
}

export interface NewThread {
  file: string;
  startLine: number;
  endLine: number;
  anchorText: string[];
  outsideDiff: boolean;
  body: string;
}

export function addThread(review: Review, thread: NewThread, ctx: EditContext): Review {
  const at = ctx.now().toISOString();
  const created: ReviewThread = {
    id: nextId(ctx, "t"),
    file: thread.file,
    startLine: thread.startLine,
    endLine: thread.endLine,
    anchorText: thread.anchorText,
    outsideDiff: thread.outsideDiff,
    status: "open",
    comments: [{ id: nextId(ctx, "c"), author: ctx.author, body: thread.body, createdAt: at }]
  };
  return touch({ ...review, threads: [...review.threads, created] }, at);
}

export function reply(review: Review, threadId: string, body: string, ctx: EditContext): Review {
  const at = ctx.now().toISOString();
  return touch(
    mapThread(review, threadId, (thread) => ({
      ...thread,
      comments: [...thread.comments, { id: nextId(ctx, "c"), author: ctx.author, body, createdAt: at }]
    })),
    at
  );
}

export function editComment(review: Review, threadId: string, commentId: string, body: string, ctx: EditContext): Review {
  const at = ctx.now().toISOString();
  return touch(
    mapThread(review, threadId, (thread) => ({
      ...thread,
      comments: thread.comments.map((comment) =>
        comment.id === commentId ? { ...comment, body, editedAt: at } : comment
      )
    })),
    at
  );
}

/** Deletes one comment; a thread left without comments is deleted with it. */
export function deleteComment(review: Review, threadId: string, commentId: string, ctx: EditContext): Review {
  const at = ctx.now().toISOString();
  const threads = review.threads
    .map((thread) =>
      thread.id === threadId ? { ...thread, comments: thread.comments.filter((c) => c.id !== commentId) } : thread
    )
    .filter((thread) => thread.comments.length > 0);
  return touch({ ...review, threads }, at);
}

export function deleteThread(review: Review, threadId: string, ctx: EditContext): Review {
  return touch({ ...review, threads: review.threads.filter((t) => t.id !== threadId) }, ctx.now().toISOString());
}

export function setThreadStatus(review: Review, threadId: string, status: ReviewThread["status"], ctx: EditContext): Review {
  return touch(mapThread(review, threadId, (thread) => ({ ...thread, status })), ctx.now().toISOString());
}

export function setFileReviewed(review: Review, file: string, reviewed: boolean, ctx: EditContext): Review {
  const others = review.reviewedFiles.filter((path) => path !== file);
  return touch({ ...review, reviewedFiles: reviewed ? [...others, file].sort() : others }, ctx.now().toISOString());
}

export function setVerdict(review: Review, verdict: ReviewVerdict, ctx: EditContext): Review {
  return touch({ ...review, verdict }, ctx.now().toISOString());
}

export function closeReview(review: Review, reason: ReviewCloseReason, ctx: EditContext): Review {
  const at = ctx.now().toISOString();
  return touch({ ...review, closed: { at, reason } }, at);
}

export function reopenReview(review: Review, ctx: EditContext): Review {
  const { closed: _closed, ...open } = review;
  return touch(open, ctx.now().toISOString());
}

function mapThread(review: Review, threadId: string, change: (thread: ReviewThread) => ReviewThread): Review {
  return { ...review, threads: review.threads.map((thread) => (thread.id === threadId ? change(thread) : thread)) };
}

function touch(review: Review, at: string): Review {
  return { ...review, updatedAt: at };
}

let counter = 0;
function nextId(ctx: EditContext, prefix: string): string {
  if (ctx.newId) return ctx.newId();
  counter = (counter + 1) % 1_000_000;
  return prefix + ctx.now().getTime().toString(36) + counter.toString(36);
}
