import type { GitCommitNode } from "@an-dr/commits-core-protocol/git";
import type { RequestMessage, ResponseMessage } from "@an-dr/commits-core-protocol/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FIXTURE_REPO, viewStateFixture } from "./fixtures";
import { createVscodeMock, receive, setupHtml } from "./setup";

let vscodeMock: ReturnType<typeof createVscodeMock>;

const commit = (hash: string): GitCommitNode => ({
  hash,
  parentHashes: [],
  author: "Alice",
  email: "alice@example.com",
  date: 1700000000,
  message: `Commit ${hash}`,
  refs: []
});

const sent = <T extends RequestMessage["command"]>(command: T) =>
  vscodeMock.sentMessages.filter(
    (message): message is Extract<RequestMessage, { command: T }> => message.command === command
  );

/** jsdom lays nothing out, so a test says itself which rows are in sight. */
const rows = { observed: new Set<Element>(), moved: (_entries: object[]) => {} };

class FakeIntersectionObserver {
  constructor(moved: (entries: object[]) => void) {
    rows.moved = moved;
  }
  observe(row: Element) {
    rows.observed.add(row);
  }
  disconnect() {
    rows.observed.clear();
  }
}

function scrollTo(hashes: string[]) {
  rows.moved(
    [...rows.observed].map((target) => ({
      target,
      isIntersecting: hashes.includes((target as HTMLElement).dataset.hash!)
    }))
  );
  vi.runOnlyPendingTimers();
}

const badge = (hash: string) =>
  document.querySelector(`.commit[data-hash="${hash}"] .commitDiffStat`);

function load(
  hashes: string[],
  more: Partial<Extract<ResponseMessage, { command: "loadCommits" }>> = {}
) {
  receive({
    command: "loadCommits",
    commits: hashes.map(commit),
    head: hashes[0] ?? null,
    moreCommitsAvailable: false,
    hard: true,
    ...more
  });
}

describe("loading commits", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    vscodeMock = createVscodeMock();
    setupHtml(viewStateFixture({ columnVisibility: { Committed: true, ID: true, Diff: true } }));
    await import("@/webview/main");
    receive({
      command: "loadBranches",
      branches: ["main"],
      head: "main",
      hard: true,
      isRepo: true,
      tags: ["v1"]
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows the commits first, and the changed lines of those in sight once they are counted", () => {
    load(["aaaa", "bbbb", "cccc", "dddd"]);
    expect(document.querySelectorAll(".commit")).toHaveLength(4);
    expect(sent("commitStats")).toEqual([]);

    scrollTo(["bbbb", "aaaa"]);
    const [first] = sent("commitStats");
    expect(first).toMatchObject({ repo: FIXTURE_REPO, hashes: ["aaaa", "bbbb"] });
    expect(badge("aaaa")).toBeNull();

    // Scrolled past while the answer was on its way, "cccc" is never asked for.
    scrollTo(["cccc"]);
    scrollTo(["dddd"]);
    receive({
      command: "commitStats",
      requestId: first.requestId,
      stats: { aaaa: [30, 1], bbbb: [1, 0] }
    });
    expect(badge("aaaa")!.innerHTML).toContain("M · +30 -1");
    expect(sent("commitStats").map(({ hashes }) => hashes)).toEqual([["aaaa", "bbbb"], ["dddd"]]);
  });

  it("asks for each commit once, also one that could not be counted", () => {
    load(["5555", "6666", "7777", "8888"]);
    scrollTo(["6666", "7777"]);
    receive({
      command: "commitStats",
      requestId: sent("commitStats")[0].requestId,
      stats: { 6666: [1, 1] }
    });
    expect(badge("6666")!.classList).toContain("appearing");
    expect(badge("7777")).toBeNull();

    load(["5555", "6666", "7777", "8888"]);
    expect(badge("6666")!.classList).not.toContain("appearing");
    scrollTo(["5555", "6666", "7777", "8888"]);
    expect(sent("commitStats").map(({ hashes }) => hashes)).toEqual([
      ["6666", "7777"],
      ["5555", "8888"]
    ]);
  });

  it("shows the size of a commit that could not be counted once it was opened", () => {
    load(["9999"]);
    scrollTo(["9999"]);
    const [{ requestId }] = sent("commitStats");
    receive({ command: "commitStats", requestId, stats: {} });
    expect(badge("9999")).toBeNull();

    const { refs: _refs, parentHashes: parents, message: body, ...node } = commit("9999");
    const file = { oldFilePath: "a", newFilePath: "a", type: "M" as const };
    receive({
      command: "commitDetails",
      commitDetails: {
        ...node,
        parents,
        body,
        committer: "Alice",
        fileChanges: [{ ...file, additions: 30, deletions: 1 }]
      }
    });
    expect(badge("9999")!.innerHTML).toContain("M · +30 -1");
  });

  it("says why there are no commits, and tries again", () => {
    load([], { error: "Git command timed out." });
    expect(document.getElementById("loadFailed")!.textContent).toContain("Git command timed out.");
    const before = sent("loadBranches").length;
    document.querySelector<HTMLElement>("#loadFailed button")!.click();
    expect(sent("loadBranches")).toHaveLength(before + 1);
    expect(document.getElementById("loadFailed")).toBeNull();
  });

  it("keeps the commits on screen when a refresh nobody asked for fails", () => {
    load(["aaaa"]);
    load([], { error: "Git command timed out.", hard: false });
    expect(document.querySelectorAll(".commit")).toHaveLength(1);
    expect(document.getElementById("loadFailed")).toBeNull();
  });

  it("asks the remote for its tags only after the commits are there", () => {
    expect(sent("remoteTags")).toEqual([]);
    load(["aaaa"]);
    expect(sent("remoteTags")).toEqual([{ command: "remoteTags", repo: FIXTURE_REPO }]);
  });
});
