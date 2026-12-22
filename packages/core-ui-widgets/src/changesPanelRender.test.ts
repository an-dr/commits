import { beforeAll, describe, expect, it } from "vitest";
import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { renderChangesCard, renderChangesPanel, renderFilesCard } from "./changesPanelRender";
import { configureWidgets } from "./widgetSettings";
import { setLocalizedStrings } from "./strings";
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";

/** Answers every string lookup with its own key, so a test can assert on it. */
const l10nStub = new Proxy({}, { get: (_target, key) => String(key) });

beforeAll(() => {
  setLocalizedStrings(l10nStub as LocalizedStrings);
  configureWidgets({ locale: "en", timeFormat: "24h", fileIcons: {}, branchPanelGroupsFirst: true, branchPanelFlattenSingleChildGroups: true, commitPanelAutoTabHeight: 480 });
});

const change = (
  path: string,
  overrides: Partial<GitWorkingTreeChange> = {}
): GitWorkingTreeChange =>
  <GitWorkingTreeChange>{
    path,
    staged: false,
    status: "M",
    additions: 1,
    deletions: 0,
    ...overrides,
  };

describe("renderChangesPanel", () => {
  it("nests changes under folders instead of listing paths beside names", () => {
    const html = renderChangesPanel([change("apps/host/src/settings.rs")], null);

    expect(html).toContain("gitFolderName");
    expect(html).toContain(">apps<");
    expect(html).toContain(">host<");
    expect(html).toContain(">settings.rs<");
    expect(html).not.toContain("changesFileDir");
  });

  it("puts staged and unstaged files in one tree, marking each row", () => {
    const html = renderChangesPanel(
      [change("src/a.ts", { staged: true }), change("src/b.ts")],
      null
    );

    expect([...html.matchAll(/gitFolderName">src</g)].length).toBe(1);
    expect(html).toContain('class="changesFile staged"');
    expect(html).toContain('class="changesFile unstaged"');
    expect([...html.matchAll(/changesFileStaged/g)].length).toBe(2);
  });

  it("keeps the data the row handlers read", () => {
    const html = renderChangesPanel([change("a.ts", { staged: true, status: "D" })], null);

    expect(html).toContain('data-path="a.ts"');
    expect(html).toContain('data-staged="true"');
    expect(html).toContain('data-status="D"');
  });

  it("offers both sides' actions on a staged rename edited since", () => {
    const html = renderChangesPanel(
      [change("b.ts", { oldPath: "a.ts", status: "R", staged: true, editedSinceStaged: true })],
      null
    );

    expect([...html.matchAll(/data-action="(\w+)"/g)].map((m) => m[1])).toEqual(["unstage", "stage", "discard"]);
    expect(html).toContain('title="changesEditedSinceStaged"');
  });

  it("marks a conflicted file apart from a modified one", () => {
    const html = renderChangesPanel([change("merge.ts", { status: "C" })], null);

    expect(html).toContain('changesFileName C"');
    expect(html).toContain('title="changesStatusConflicted"');
  });

  it("renders each row as a list item, since the tree owns the list", () => {
    const html = renderChangesPanel([change("a.ts")], null);

    expect(html).toContain('<li class="changesFile');
    expect(html).not.toContain('<div class="changesFile');
  });

  it("keeps a folder closed when the caller remembers it that way", () => {
    const html = renderChangesPanel([change("src/a.ts")], null, new Set(["src"]));

    expect(html).toContain('<li class="closed">');
    expect(html).toContain("gitFolderContents hidden");
  });

  it("keeps both rows of a file that is staged and then edited again", () => {
    // git status reports "1 MM path" as two changes sharing one path: the index
    // side and the worktree side. Both are actionable, so both must be listed.
    const html = renderChangesPanel(
      [change("src/a.ts", { staged: true }), change("src/a.ts", { staged: false })],
      null
    );

    // escapeHtml encodes the separator, so the path appears as src&#x2F;a.ts.
    expect([...html.matchAll(/data-path="src&#x2F;a\.ts"/g)].length).toBe(2);
    expect(html).toContain('class="changesFile staged"');
    expect(html).toContain('class="changesFile unstaged"');
    // Still one folder holding them, and each row named after the file itself.
    expect([...html.matchAll(/gitFolderName">src</g)].length).toBe(1);
    expect([...html.matchAll(/>a\.ts</g)].length).toBe(2);
  });

  it("never shows the tree key it uses to keep the two sides apart", () => {
    const html = renderChangesPanel([change("a.ts", { staged: true })], null);

    expect(html).toContain('changesFileName M">a.ts</span>');
    expect(html).not.toContain("\u0000");
    expect(html).not.toContain("a.ts</span>true");
  });

  it("reports an error instead of a tree", () => {
    expect(renderChangesPanel([], "boom")).toContain("boom");
  });

  it("says there is nothing to commit when the tree is clean", () => {
    expect(renderChangesPanel([], null)).toContain("changesNothingToCommit");
  });

  it("offers unstage for a staged row and stage plus discard otherwise", () => {
    const staged = renderChangesPanel([change("a.ts", { staged: true })], null);
    const unstaged = renderChangesPanel([change("a.ts")], null);

    expect(staged).toContain('data-action="unstage"');
    expect(staged).not.toContain('data-action="discard"');
    expect(unstaged).toContain('data-action="stage"');
    expect(unstaged).toContain('data-action="discard"');
  });

  it("wraps changes in a card with a unique-file count badge", () => {
    const card = renderChangesCard(
      [change("src/a.ts", { staged: true }), change("src/a.ts", { staged: false }), change("src/b.ts")],
      null
    );
    expect(card).toContain('class="ncdChangesCard"');
    expect(card).toContain(">ncdFilesHeading<");
    expect(card).toContain('<span class="ncdChangesCount">2</span>');

    const clean = renderChangesCard([], null);
    expect(clean).not.toContain("ncdChangesCount");
  });

  it("heads the card with the line totals of every change", () => {
    const card = renderChangesCard([change("a.ts"), change("b.ts")], null);
    expect(card).toContain('<span class="ncdChangesTotals">');
  });

  it("lists files flat with their folder when asked for a list", () => {
    const card = renderChangesCard([change("src/deep/a.ts"), change("b.ts")], null, new Set(), "list");
    expect(card).toContain('class="gitFolderContents fileList"');
    expect(card).toContain('<span class="fileListFolder">src&#x2F;deep</span>');
    expect(card).not.toContain('class="gitFolder"');
  });

  it("offers the other layout in the header only when a layout is given", () => {
    expect(renderChangesCard([change("a.ts")], null, new Set(), "tree")).toContain('data-layout="list"');
    expect(renderChangesCard([change("a.ts")], null, new Set(), "list")).toContain('data-layout="tree"');
    expect(renderChangesCard([change("a.ts")], null)).not.toContain("ncdLayoutSwitch");
  });

  it("names the card and leaves out the totals when it has none to show", () => {
    const files = renderFilesCard("Files", 2, { additions: 5, deletions: 3 }, "");
    expect(files).toContain("<span>Files</span>");
    expect(files).toContain(">+5<");
    expect(files).toContain(">&minus;3<");
    expect(renderFilesCard("Files", 2, null, "")).not.toContain("ncdChangesTotals");
    expect(renderFilesCard("Files", 0, { additions: 0, deletions: 0 }, "")).not.toContain("ncdChangesTotals");
  });
});
