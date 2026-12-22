/**
 * Requests to the host's review store and review Git reads, matched to their
 * answers by request id. The graph view consumes the general diff queries, so
 * reviews use only these two messages and never see the graph's traffic.
 */
import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import { parseReview, serializeReview, type Review, type ReviewParseResult } from "@an-dr/commits-core-protocol/review";
import type { GitFileChange } from "@an-dr/commits-core-protocol/git";
import { AGENT_GUIDE_FILE, renderAgentGuide } from "@an-dr/commits-core-review/export";
import { sendMessage } from "../utils/host";

type StoreAnswer = QueryResult<"reviewStore">;
type GitAnswer = QueryResult<"reviewGit">;

let nextRequestId = 1;
const pending = new Map<number, (answer: StoreAnswer | GitAnswer) => void>();
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (event) => {
    const msg = event.data as { command?: string; requestId?: number };
    if ((msg.command === "reviewStore" || msg.command === "reviewGit") && typeof msg.requestId === "number") {
      const resolve = pending.get(msg.requestId);
      pending.delete(msg.requestId);
      resolve?.(msg as StoreAnswer | GitAnswer);
    }
  });
}

type StoreRequest =
  | { op: "list" }
  | { op: "write"; id: string; content: string }
  | { op: "delete"; id: string }
  | { op: "export"; fileName: string; content: string };

type GitRequest =
  | { op: "tree"; hash: string }
  | { op: "range"; base: string; head: string }
  | { op: "resolve"; ref: string }
  | { op: "mergeBase"; a: string; b: string }
  | { op: "isAncestor"; ancestor: string; descendant: string }
  | { op: "heads" }
  | { op: "files"; base: string; head: string }
  | { op: "show"; hash: string; path: string }
  | { op: "author" };

function ask<T>(command: "reviewStore" | "reviewGit", repo: string, request: StoreRequest | GitRequest): Promise<T> {
  listen();
  const requestId = nextRequestId++;
  return new Promise<T>((resolve) => {
    pending.set(requestId, resolve as (answer: StoreAnswer | GitAnswer) => void);
    sendMessage({ command, repo, requestId, ...request } as Parameters<typeof sendMessage>[0]);
  });
}

function check<T extends { error: string | null }>(answer: T): T {
  if (answer.error !== null) throw new Error(answer.error);
  return answer;
}

/** Every review stored in `repo`, parsed; files that do not parse are reported, not dropped. */
export async function listReviews(repo: string): Promise<ReviewParseResult[]> {
  const answer = check(await ask<StoreAnswer>("reviewStore", repo, { op: "list" }));
  return (answer.files ?? []).map(parseReview);
}

/** Repositories whose review folder got this version's agent guide in this session. */
const guided = new Set<string>();

/**
 * Saves a review. The first save in a repository each session also writes
 * the agent guide next to the reviews, so an agent that finds the folder
 * knows how to work through them and close what it fixed.
 */
export async function saveReview(repo: string, review: Review): Promise<void> {
  check(await ask<StoreAnswer>("reviewStore", repo, { op: "write", id: review.id, content: serializeReview(review) }));
  if (!guided.has(repo)) {
    guided.add(repo);
    await exportFile(repo, AGENT_GUIDE_FILE, renderAgentGuide()).catch(() => guided.delete(repo));
  }
}

export async function deleteReview(repo: string, id: string): Promise<void> {
  check(await ask<StoreAnswer>("reviewStore", repo, { op: "delete", id }));
}

/** Writes an export and returns where it went. */
export async function exportFile(repo: string, fileName: string, content: string): Promise<string> {
  const { path } = check(await ask<StoreAnswer>("reviewStore", repo, { op: "export", fileName, content }));
  return `${repo}/${path ?? fileName}`;
}

export async function changedFiles(repo: string, base: string, head: string): Promise<GitFileChange[]> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "files", base, head })).fileChanges ?? [];
}

export async function filesAt(repo: string, hash: string): Promise<string[]> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "tree", hash })).paths ?? [];
}

/** A file's content at a commit, or null when it does not exist there or is binary. */
export async function fileAt(repo: string, hash: string, path: string): Promise<string | null> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "show", hash, path })).content ?? null;
}

export async function commitsInRange(repo: string, base: string, head: string): Promise<string[]> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "range", base, head })).hashes ?? [];
}

export async function resolveRef(repo: string, ref: string): Promise<string | null> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "resolve", ref })).hash ?? null;
}

export async function mergeBase(repo: string, a: string, b: string): Promise<string | null> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "mergeBase", a, b })).hash ?? null;
}

export async function isAncestor(repo: string, ancestor: string, descendant: string): Promise<boolean> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "isAncestor", ancestor, descendant })).result ?? false;
}

/** Git `user.name` for the repository, or an empty string when unset. */
export async function authorName(repo: string): Promise<string> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "author" })).name ?? "";
}

export async function branchHeads(repo: string): Promise<{ [branch: string]: string }> {
  return check(await ask<GitAnswer>("reviewGit", repo, { op: "heads" })).heads ?? {};
}
