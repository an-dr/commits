import { beforeAll, describe, expect, it } from "vitest";
import type { GitCommitDetails, GitCommitNode } from "@an-dr/commits-core-protocol/git";
import {
  commitDetailsText,
  countAuthors,
  formatRelativeDate,
  relatePair,
  renderAuthorModal,
  renderCommitDock,
  renderCommitModal,
  renderManyDock,
  renderWorkingTreeDock,
  sumChanges,
  titleCounterClass
} from "./commitDetailsDock";
import { setLocalizedStrings } from "./strings";
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";

/** Answers every string lookup with its own key, so a test can assert on it. */
const l10nStub = new Proxy({}, { get: (_target, key) => String(key) });

beforeAll(() => {
  setLocalizedStrings(l10nStub as LocalizedStrings);
});

const details: GitCommitDetails = {
  hash: "9fe5a82c41d0e7b3a61f2e8d05c9b7714aa3e0f1",
  parents: ["730b935aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"],
  author: "Ada Lovelace",
  email: "ada@example.com",
  date: 1_765_000_000,
  committer: "GitHub",
  body: "feat: lanes <keep>\n\nBody line",
  fileChanges: [
    { oldFilePath: "a", newFilePath: "a", type: "M", additions: 3, deletions: 1 },
    { oldFilePath: "b", newFilePath: "b", type: "A", additions: null, deletions: null }
  ]
};

const node = (hash: string, parents: string[], author = "Ada", date = 1_765_000_000): GitCommitNode => ({
  hash,
  parentHashes: parents,
  author,
  email: `${author}@example.com`,
  date,
  message: `title ${hash}\n\nbody`,
  refs: []
});

describe("commit details dock", () => {
  it("sums change counts and skips binary files", () => {
    expect(sumChanges(details.fileChanges)).toEqual({ additions: 3, deletions: 1 });
  });

  it("formats relative dates in the largest whole unit", () => {
    const now = 1_765_000_000 * 1000;
    expect(formatRelativeDate(1_765_000_000 - 2 * 86400, "en", now)).toBe("2 days ago");
    expect(formatRelativeDate(1_765_000_000, "en", now)).toBe("this minute");
  });

  it("renders one commit with escaped title, body, short hash and committer", () => {
    const html = renderCommitDock({ details, node: undefined, avatar: null, locale: "en" });
    expect(html).toContain("feat: lanes &lt;keep&gt;");
    expect(html).toContain('class="ncdBody ncdMarkdown"><p>Body line</p>');
    expect(html).toContain(">9fe5a82<");
    expect(html).toContain('data-ncd-action="openModal"');
    expect(html).toContain("ncdCommittedBy");
  });

  it("keeps the classic form ids so the same wiring drives the working-tree area", () => {
    const html = renderWorkingTreeDock({
      draft: { title: "", body: "" },
      amend: false,
      branch: "main",
      head: "150fcb9000",
      staged: 2,
      unstaged: 1,
      author: { name: "Ada", email: "ada@example.com", source: "commit" },
      preview: false
    });
    for (const id of ["changesTitle", "changesBody", "changesAmend", "changesCommitBtn"]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toMatch(/id="changesCommitBtn"[^>]*disabled/);
    expect(html).toContain("&rarr; main");
    expect(html).toContain("ncdAuthorThisCommit");
    expect(html).not.toContain('class="ncdComposer preview"');
  });

  it("folds the description away only when there is one", () => {
    const collapsed = renderCommitDock({ details, node: undefined, avatar: null, locale: "en" }, true);
    expect(collapsed).toContain('class="ncdDock ncdCommitDock bodyCollapsed"');
    expect(collapsed).toContain('class="ncdHashDate"');
    const titleOnly = renderCommitDock(
      { details: { ...details, body: "only a title" }, node: undefined, avatar: null, locale: "en" },
      true
    );
    expect(titleOnly).not.toContain("bodyCollapsed");
    expect(titleOnly).not.toContain("toggleBody");
  });

  it("draws refs in the graph's shapes", () => {
    const html = renderCommitDock({
      details,
      node: { ...node("h", []), refs: [{ hash: "h", name: "main", type: "head" }, { hash: "h", name: "v1", type: "tag" }] },
      avatar: null,
      locale: "en"
    });
    expect(html).toContain('class="gitRef head"');
    expect(html).toContain('class="gitRef tag"');
  });

  it("starts the author window on the scope the identity comes from", () => {
    const html = renderAuthorModal({ name: "Ada", email: "a@b.c", scope: "global" });
    expect(html).toMatch(/value="global" checked/);
    expect(html).toContain('id="ncdAuthorName" type="text" autocomplete="off" value="Ada"');
  });

  it("disables amend when there is no commit to amend", () => {
    const html = renderWorkingTreeDock({
      draft: { title: "x", body: "" },
      amend: false,
      branch: null,
      head: null,
      staged: 0,
      unstaged: 0,
      author: null,
      preview: true
    });
    expect(html).toMatch(/id="changesAmend"[^>]*disabled/);
    expect(html).toContain('class="ncdComposer preview"');
  });

  it("colours the title counter past the soft and hard limits", () => {
    expect(titleCounterClass("a".repeat(50))).toBe("");
    expect(titleCounterClass("a".repeat(51))).toBe(" warn");
    expect(titleCounterClass("a".repeat(73))).toBe(" over");
  });

  it("relates two commits by walking parents from the newer one", () => {
    const graph: Record<string, string[]> = { d: ["c"], c: ["b", "x"], b: ["a"], x: ["a"], a: [] };
    const parentsOf = (hash: string) => graph[hash];
    expect(relatePair("a", "d", parentsOf)).toEqual({ ahead: 4, linear: true });
    expect(relatePair("b", "x", parentsOf)).toEqual({ ahead: null, linear: false });
  });

  it("counts authors most first and summarises many commits", () => {
    const nodes = [node("c", ["b"], "Ada"), node("b", ["a"], "Bob"), node("a", [], "Ada")];
    expect(countAuthors(nodes).map((a) => [a.author, a.count])).toEqual([
      ["Ada", 2],
      ["Bob", 1]
    ]);
    const html = renderManyDock(nodes, false, "en");
    expect(html).toContain("ncdNotContiguous");
    expect(html.match(/<li /g)).toHaveLength(3);
  });

  it("renders every detail in the window and in its text form", () => {
    const html = renderCommitModal({ details, node: undefined, avatar: null, locale: "en" });
    expect(html).toContain(details.hash);
    expect(html).toContain("ada@example.com");
    const text = commitDetailsText(details, undefined);
    expect(text).toContain(`commit ${details.hash}`);
    expect(text).toContain("Changes: 2 files, +3 -1");
    expect(text.endsWith("Body line")).toBe(true);
  });
});
