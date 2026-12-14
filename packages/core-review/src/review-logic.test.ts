import { describe, expect, it } from "vitest";
import type { Review } from "@an-dr/commits-core-protocol/review";
import { captureAnchor, locateAnchor, splitLines } from "./anchor";
import {
  addThread,
  closeReview,
  createReview,
  deleteComment,
  reopenReview,
  reply,
  setFileReviewed,
  setThreadStatus,
  type EditContext
} from "./edit";
import { AGENT_TODO_FILE, REVIEW_GUIDE_PATH, renderAgentTodo, renderMarkdown } from "./export";
import { createFollowUp, sortForFollowUp } from "./followUp";
import { changedNewLines, lineDiff } from "./lineDiff";
import { autoCloseReason, chipsByHead, isOutdated, reviewByBranch, reviewChain, summarise } from "./state";

const HEAD = "b".repeat(40);
const BASE = "a".repeat(40);

function context(): EditContext {
  let tick = 0;
  let id = 0;
  return {
    now: () => new Date(Date.UTC(2026, 11, 14, 19, 0, tick++)),
    author: "Andrei",
    newId: () => "id" + ++id
  };
}

function branchReview(ctx = context()): Review {
  return createReview({ kind: "branch", base: BASE, head: HEAD, branch: "feature/x", baseLabel: "main", diff: "merge" }, ctx);
}

describe("anchor", () => {
  const file = ["a", "b", "c", "b", "c"];

  it("captures the commented lines, clamped to the file", () => {
    expect(captureAnchor(file, 2, 3)).toEqual(["b", "c"]);
    expect(captureAnchor(file, 4, 9)).toEqual(["b", "c"]);
  });

  it("finds moved lines and prefers the occurrence nearest the old position", () => {
    expect(locateAnchor(["b", "c"], file, 4)).toEqual({ startLine: 4, endLine: 5 });
    expect(locateAnchor(["b", "c"], file, 1)).toEqual({ startLine: 2, endLine: 3 });
    expect(locateAnchor(["c"], ["x", ...file], 3)).toEqual({ startLine: 4, endLine: 4 });
  });

  it("ignores trailing whitespace and reports lines that are gone", () => {
    expect(locateAnchor(["b  "], ["a", "b\r"], 1)).toEqual({ startLine: 2, endLine: 2 });
    expect(locateAnchor(["z"], file, 1)).toBeNull();
    expect(locateAnchor([], file, 1)).toBeNull();
  });

  it("splits content without a phantom last line", () => {
    expect(splitLines("a\r\nb\n")).toEqual(["a", "b"]);
    expect(splitLines("")).toEqual([""]);
  });
});

describe("editing", () => {
  it("adds threads, replies, resolves and stamps every change", () => {
    const ctx = context();
    let review = branchReview(ctx);
    review = addThread(review, { file: "src/a.ts", startLine: 3, endLine: 3, anchorText: ["x"], outsideDiff: false, body: "why?" }, ctx);
    review = reply(review, review.threads[0].id, "because", ctx);
    review = setThreadStatus(review, review.threads[0].id, "resolved", ctx);
    expect(review.threads[0]).toMatchObject({ status: "resolved", comments: [{ body: "why?", author: "Andrei" }, { body: "because" }] });
    expect(review.updatedAt > review.createdAt).toBe(true);
  });

  it("removes a thread with its last comment", () => {
    const ctx = context();
    let review = addThread(branchReview(ctx), { file: "a", startLine: 1, endLine: 1, anchorText: [], outsideDiff: false, body: "x" }, ctx);
    review = deleteComment(review, review.threads[0].id, review.threads[0].comments[0].id, ctx);
    expect(review.threads).toEqual([]);
  });

  it("tracks reviewed files and closes and reopens", () => {
    const ctx = context();
    let review = setFileReviewed(branchReview(ctx), "b", true, ctx);
    review = setFileReviewed(review, "a", true, ctx);
    review = setFileReviewed(review, "b", false, ctx);
    expect(review.reviewedFiles).toEqual(["a"]);
    review = closeReview(review, "manual", ctx);
    expect(review.closed?.reason).toBe("manual");
    expect(reopenReview(review, ctx).closed).toBeUndefined();
  });
});

describe("follow-up", () => {
  const ctx = context();
  let previous = branchReview(ctx);
  for (const [file, line, text] of [
    ["kept.ts", 2, "keep me"],
    ["changed.ts", 1, "old code"],
    ["gone.ts", 1, "anything"]
  ] as const) {
    previous = addThread(previous, { file, startLine: line, endLine: line, anchorText: [text], outsideDiff: false, body: file }, ctx);
  }
  previous = addThread(previous, { file: "kept.ts", startLine: 9, endLine: 9, anchorText: ["x"], outsideDiff: false, body: "done" }, ctx);
  previous = setThreadStatus(previous, previous.threads[3].id, "resolved", ctx);

  const files: Record<string, string[]> = { "kept.ts": ["new first line", "a", "keep me"], "changed.ts": ["new code"] };
  const fileAt = (path: string) => files[path] ?? null;

  it("sorts open threads into still applies, code changed and file gone", () => {
    const items = sortForFollowUp(previous, fileAt);
    expect(items.map((item) => [item.thread.file, item.bucket])).toEqual([
      ["kept.ts", "stillApplies"],
      ["changed.ts", "codeChanged"],
      ["gone.ts", "fileGone"]
    ]);
    expect(items[0].newLines).toEqual({ startLine: 3, endLine: 3 });
    expect(items[1].currentText).toEqual(["new code"]);
  });

  it("carries threads by decision and links the reviews", () => {
    const items = sortForFollowUp(previous, fileAt);
    const target = { ...previous.target, head: "c".repeat(40) };
    const followUp = createFollowUp(previous, target, items, { [items[1].thread.id]: "keep", [items[2].thread.id]: "drop" }, fileAt, ctx);
    expect(followUp.previousReviewId).toBe(previous.id);
    expect(followUp.threads.map((t) => [t.file, t.startLine, t.carriedFrom?.bucket])).toEqual([
      ["kept.ts", 3, "stillApplies"],
      ["changed.ts", 1, "codeChanged"]
    ]);
    const kept = createFollowUp(previous, target, items, {}, fileAt, ctx);
    expect(kept.threads[2]).toMatchObject({ file: "gone.ts", fileNote: true });
    expect(reviewChain(previous, [followUp, previous]).map((r) => r.id)).toEqual([previous.id, followUp.id]);
  });
});

describe("state", () => {
  it("reports outdated branch reviews and why one closes on its own", () => {
    const review = branchReview();
    expect(isOutdated(review, { head: HEAD, mergedIntoBase: false })).toBe(false);
    expect(isOutdated(review, { head: "c".repeat(40), mergedIntoBase: false })).toBe(true);
    expect(autoCloseReason(review, { head: null, mergedIntoBase: true })).toBe("branchMerged");
    expect(autoCloseReason(review, { head: null, mergedIntoBase: false })).toBe("branchDeleted");
    expect(autoCloseReason(review, { head: HEAD, mergedIntoBase: false })).toBeNull();
  });

  it("puts one chip on each head and ignores closed reviews", () => {
    const ctx = context();
    const older = branchReview(ctx);
    const newer = setFileReviewed(branchReview(ctx), "a", true, ctx);
    const closed = closeReview(createReview({ kind: "commit", base: BASE, head: "d".repeat(40), diff: "full" }, ctx), "manual", ctx);
    expect(chipsByHead([older, newer, closed]).get(HEAD)?.id).toBe(newer.id);
    expect(chipsByHead([closed]).size).toBe(0);
    expect(reviewByBranch([older, newer]).get("feature/x")?.id).toBe(newer.id);
    expect(summarise(newer)).toMatchObject({ open: 0, reviewedFiles: 1, outdated: false, closed: false });
  });
});

describe("export", () => {
  const ctx = context();
  let review = branchReview(ctx);
  review = addThread(review, { file: "b.ts", startLine: 4, endLine: 6, anchorText: [], outsideDiff: true, body: "line one\nline two" }, ctx);
  review = addThread(review, { file: "a.ts", startLine: 1, endLine: 1, anchorText: [], outsideDiff: false, body: "fix" }, ctx);
  review = reply(review, review.threads[1].id, "agreed", ctx);

  it("renders Markdown grouped by file", () => {
    expect(renderMarkdown(review)).toBe(
      [
        "# Review: feature/x against main",
        "",
        "Verdict: In progress. 2 open comments.",
        "",
        "## a.ts",
        "",
        "### Line 1",
        "",
        "**Andrei**: fix",
        "",
        "**Andrei**: agreed",
        "",
        "## b.ts",
        "",
        "### Lines 4-6 (outside the diff)",
        "",
        "**Andrei**: line one",
        "line two",
        ""
      ].join("\n")
    );
  });

  it("renders the agent to-do as a checklist", () => {
    expect(AGENT_TODO_FILE.startsWith("tmp-")).toBe(true);
    const todo = renderAgentTodo(review);
    const [b, a] = review.threads;
    expect(todo).toContain("- [ ] `a.ts:1` fix _(thread `" + a.id + "`)_\n  - Andrei: agreed\n");
    expect(todo).toContain("- [ ] `b.ts:4-6` (outside the diff) line one line two _(thread `" + b.id + "`)_\n");
    expect(todo).toContain(REVIEW_GUIDE_PATH);
  });
});


describe("lineDiff", () => {
  it("pairs unchanged lines and marks the rest", () => {
    const rows = lineDiff(["a", "b", "c"], ["a", "x", "c", "d"]);
    expect(rows.map((r) => r.kind + ":" + r.text)).toEqual(["same:a", "del:b", "add:x", "same:c", "add:d"]);
    expect(rows[2]).toMatchObject({ newLine: 2 });
    expect([...changedNewLines(rows)]).toEqual([2, 4]);
  });

  it("handles empty sides", () => {
    expect(lineDiff([], ["a"]).map((r) => r.kind)).toEqual(["add"]);
    expect(lineDiff(["a"], []).map((r) => r.kind)).toEqual(["del"]);
    expect(lineDiff([], [])).toEqual([]);
  });
});
