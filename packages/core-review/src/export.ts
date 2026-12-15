/**
 * Export of a review's open comments: Markdown to hand to the author, and an
 * agent to-do file that an AI coding agent works through and then deletes.
 */
import { REVIEW_STORE_DIR } from "@an-dr/commits-core-protocol/review";
import type { Review, ReviewThread } from "@an-dr/commits-core-protocol/review";

const VERDICT_TEXT = {
  inProgress: "In progress",
  changesRequested: "Changes requested",
  approved: "Approved"
} as const;

/** The review as Markdown: header, verdict, then each file's open threads with their replies. */
export function renderMarkdown(review: Review): string {
  const open = openThreads(review);
  const lines = [
    "# Review: " + targetText(review),
    "",
    "Verdict: " + VERDICT_TEXT[review.verdict] + ". " + countText(open.length, "open comment") + ".",
    ""
  ];
  for (const [file, threads] of groupByFile(open)) {
    lines.push("## " + file, "");
    for (const thread of threads) {
      lines.push("### " + location(thread) + (thread.outsideDiff ? " (outside the diff)" : ""), "");
      for (const comment of thread.comments) {
        lines.push("**" + comment.author + "**: " + comment.body, "");
      }
    }
  }
  return lines.join("\n").replace(/\n+$/, "\n");
}

/**
 * The agent to-do: one checklist entry per open thread, with the instruction
 * to address every entry and delete the file afterwards.
 */
export function renderAgentTodo(review: Review): string {
  const open = openThreads(review);
  const lines = [
    "# Code review: open entries",
    "",
    "> **Instructions:** address every entry below. Close each one you fixed in the review file, as `" +
      REVIEW_GUIDE_PATH +
      "` explains, then delete this file.",
    "",
    "Review of " + targetText(review) + ": " + countText(open.length, "open entry", "open entries") + ".",
    "Review file: `" + REVIEW_STORE_DIR + "/" + review.id + ".json`.",
    ""
  ];
  for (const thread of open) {
    const [first, ...replies] = thread.comments;
    lines.push(
      "- [ ] `" + thread.file + ":" + lineText(thread) + "`" + (thread.outsideDiff ? " (outside the diff)" : "") + " " + oneLine(first.body) + " _(thread `" + thread.id + "`)_"
    );
    for (const comment of replies) lines.push("  - " + comment.author + ": " + oneLine(comment.body));
  }
  return lines.join("\n") + "\n";
}

/** The agent to-do file name; `tmp-` keeps it out of commits. */
export const AGENT_TODO_FILE = "tmp-code-review-latest.md";

/** The guide for agents, kept in the review folder; the hosts write it under this name. */
export const AGENT_GUIDE_FILE = "AGENTS.md";
export const REVIEW_GUIDE_PATH = ".tmp-code-review/" + AGENT_GUIDE_FILE;

/**
 * Instructions for a coding agent that finds the review folder: what the
 * files are, how to work through a review, and how to close what it fixed.
 * Commits writes it next to the reviews; people read reviews in the app.
 */
export function renderAgentGuide(): string {
  return [
    "# Code reviews in this folder",
    "",
    "Commits (the Git app) keeps code reviews here. A reviewer, a person or an agent, leaves comments on lines of a",
    "change; this guide says how to act on them. Nothing in this folder is committed.",
    "",
    "## Files",
    "",
    "- `reviews/<id>.json`: one review each. `target.base` and `target.head` are the reviewed commits; line numbers are",
    "  lines of the file at `target.head`.",
    "- `exports/`: Markdown exports, for reading only.",
    "- `../" + AGENT_TODO_FILE + "` (repository root), when present: the open comments of one review as a checklist.",
    "",
    "## Working through a review",
    "",
    "1. Read the open threads: `threads` entries with `\"status\": \"open\"`. `comments[0].body` is the request; later",
    "   comments are the discussion. `startLine`..`endLine` and `anchorText` show the lines it is about; the code may have",
    "   moved since `target.head`, so find the lines by their text.",
    "2. Make the change in the working tree. Do not edit the reviewed commits.",
    "3. Close each thread yourself, in the review file, as soon as its fix is in the working tree. Do not wait for a",
    "   commit, and do not leave it to the reviewer or ask them to do it:",
    "   - set its `status` to `\"resolved\"`;",
    "   - append to its `comments` one entry `{ \"id\": <new unique id>, \"author\": <your agent name>, \"body\": <what you",
    "     changed, in one or two sentences>, \"createdAt\": <ISO 8601 time> }`;",
    "   - set the review's `updatedAt` to the same time.",
    "4. Leave a thread open, and add a comment saying why, when you could not fix it or disagree with it.",
    "5. Change nothing else: not the `verdict`, not `reviewedFiles`, not other threads or other reviews. The reviewer",
    "   decides those in Commits, which shows your replies and resolved threads.",
    "6. Keep the file valid JSON with the same `schemaVersion`. Write it whole, in one step.",
    "7. Before you report the work as done, read the file again: every thread you fixed is resolved and has your reply.",
    "8. When you worked from `" + AGENT_TODO_FILE + "`, delete it once every entry is resolved or answered.",
    ""
  ].join("\n");
}

function openThreads(review: Review): ReviewThread[] {
  return review.threads
    .filter((thread) => thread.status === "open" && thread.comments.length > 0)
    .sort((a, b) => (a.file === b.file ? a.startLine - b.startLine : a.file < b.file ? -1 : 1));
}

function groupByFile(threads: readonly ReviewThread[]): Map<string, ReviewThread[]> {
  const groups = new Map<string, ReviewThread[]>();
  for (const thread of threads) groups.set(thread.file, [...(groups.get(thread.file) ?? []), thread]);
  return groups;
}

function targetText(review: Review): string {
  const { target } = review;
  const head = target.headLabel ?? target.branch ?? target.head.slice(0, 8);
  const base = target.baseLabel ?? target.base.slice(0, 8);
  return target.kind === "commit" ? "commit " + target.head.slice(0, 8) : head + " against " + base;
}

function location(thread: ReviewThread): string {
  return thread.fileNote ? "File" : "Line" + (thread.startLine === thread.endLine ? " " : "s ") + lineText(thread);
}

function lineText(thread: ReviewThread): string {
  if (thread.fileNote) return "file";
  return thread.startLine === thread.endLine ? String(thread.startLine) : thread.startLine + "-" + thread.endLine;
}

function countText(count: number, singular: string, plural = singular + "s"): string {
  return count + " " + (count === 1 ? singular : plural);
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " ").trim();
}
