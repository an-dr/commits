import { beforeAll, describe, expect, it } from "vitest";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import {
  joinCommitMessage,
  splitCommitMessage,
  renderChangesPanel,
} from "@an-dr/commits-core-ui-widgets/changesPanelRender";
import { renderWorkingTreeDock } from "@an-dr/commits-core-ui-widgets/commitDetailsDock";
import { configureWidgets } from "@an-dr/commits-core-ui-widgets/widgetSettings";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";

/** The commit form for a draft, with the rest of the working tree held fixed. */
const renderChangesFooter = (draft: { title: string; body: string }, amend: boolean) =>
  renderWorkingTreeDock({
    draft,
    amend,
    branch: "main",
    head: "0123456789",
    staged: 1,
    unstaged: 0,
    author: null,
    preview: false
  });

/** The panel reads strings and file icons from the page globals. */
beforeAll(() => {
  setLocalizedStrings(createLocalizedStrings((text) => text));
  configureWidgets({ locale: "en", timeFormat: "24h", fileIcons: {}, branchPanelGroupsFirst: true, branchPanelFlattenSingleChildGroups: true, commitPanelAutoTabHeight: 480 });
});

describe("renderChangesPanel", () => {
  it("separates what is staged from what is not", () => {
    const html = renderChangesPanel(
      [change({ path: "src/a.ts", staged: true }), change({ path: "src/b.ts", staged: false })],
      null
    );

    expect(html).toContain("Staged Changes");
    expect(html).toContain("Changes");
    expect(html.indexOf("Staged Changes")).toBeLessThan(html.indexOf("src&#x2F;b.ts"));
    expect(html).toContain('data-staged="true"');
    expect(html).toContain('data-staged="false"');
  });

  it("marks each row staged or unstaged, having no section to say it", () => {
    const html = renderChangesPanel(
      [
        change({ path: "one.ts", staged: true }),
        change({ path: "two.ts", staged: true }),
        change({ path: "three.ts", staged: false }),
      ],
      null
    );

    expect([...html.matchAll(/class="changesFile staged"/g)].length).toBe(2);
    expect([...html.matchAll(/class="changesFile unstaged"/g)].length).toBe(1);
  });

  it("nests a file under one folder per path segment", () => {
    const html = renderChangesPanel([change({ path: "src/deep/file.ts" })], null);

    expect(html).toContain(">file.ts<");
    expect(html).toContain(">src<");
    expect(html).toContain(">deep<");
    expect(html).not.toContain("changesFileDir");
  });

  it("shows line counts only when Git reported them", () => {
    const withCounts = renderChangesPanel([change({ additions: 4, deletions: 2 })], null);
    const withoutCounts = renderChangesPanel([change({ additions: null, deletions: null })], null);

    expect(withCounts).toContain("+4");
    expect(withCounts).toContain("-2");
    expect(withoutCounts).not.toContain("changesFileCounts");
  });

  it("names where a renamed file came from", () => {
    const html = renderChangesPanel(
      [change({ path: "new.ts", oldPath: "old.ts", status: "R" })],
      null
    );

    expect(html).toContain("old.ts");
    expect(html).toContain('data-status="R"');
  });

  it("offers each side only the actions that apply to it", () => {
    const html = renderChangesPanel(
      [change({ path: "staged.ts", staged: true }), change({ path: "live.ts", staged: false })],
      null
    );
    // One tree orders by name, so the rows are found by path rather than by
    // assuming the staged one comes first.
    const rowFor = (path: string): string => {
      const start = html.indexOf(`data-path="${path}"`);
      return html.slice(start, html.indexOf("</li>", start));
    };
    const stagedRow = rowFor("staged.ts");
    const unstagedRow = rowFor("live.ts");

    expect(stagedRow).toContain('data-action="unstage"');
    expect(stagedRow).not.toContain('data-action="discard"');
    expect(unstagedRow).toContain('data-action="stage"');
    expect(unstagedRow).toContain('data-action="discard"');
  });

  it("reports a clean tree and a failed read differently", () => {
    expect(renderChangesPanel([], null)).toContain("Nothing to commit");
    expect(renderChangesPanel([], "fatal: not a git repository")).toContain("not a git repository");
  });

  it("sorts each section by path", () => {
    const html = renderChangesPanel(
      [change({ path: "b.ts" }), change({ path: "a.ts" })],
      null
    );

    expect(html.indexOf(">a.ts<")).toBeLessThan(html.indexOf(">b.ts<"));
  });
});

describe("the commit form", () => {
  it("keeps the title and body the user typed and the amend choice", () => {
    const html = renderChangesFooter({ title: "half-written title", body: "and a body" }, true);

    expect(html).toContain('id="changesTitle"');
    expect(html).toContain('value="half-written title"');
    expect(html).toContain(">and a body</textarea>");
    expect(html).toContain('id="changesAmend" type="checkbox" checked');
    expect(html).toContain("Commit");
  });

  it("disables the commit button until there is a title", () => {
    expect(renderChangesFooter({ title: "  ", body: "body only" }, false)).toContain(
      'id="changesCommitBtn" class="roundedBtn" title="Ctrl+Enter" disabled'
    );
    expect(renderChangesFooter({ title: "fix", body: "" }, false)).not.toMatch(/id="changesCommitBtn"[^>]*disabled/);
  });

  it("escapes a title and body that look like markup", () => {
    const html = renderChangesFooter({ title: '"><script>x</script>', body: "<script>y</script>" }, false);

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("commit message title and body", () => {
  it("joins them with a blank line and drops an empty body", () => {
    expect(joinCommitMessage({ title: " fix: x ", body: "\nwhy\n\n" })).toBe("fix: x\n\nwhy");
    expect(joinCommitMessage({ title: "fix: x", body: "  \n" })).toBe("fix: x");
  });

  it("splits a recorded message back into the same parts", () => {
    expect(splitCommitMessage("fix: x\r\n\r\nwhy\nmore\n")).toEqual({ title: "fix: x", body: "why\nmore" });
    expect(splitCommitMessage("only a title")).toEqual({ title: "only a title", body: "" });
    const draft = { title: "feat: y", body: "line one\n\nline two" };
    expect(splitCommitMessage(joinCommitMessage(draft))).toEqual(draft);
  });
});
function change(overrides: Partial<GitWorkingTreeChange> = {}): GitWorkingTreeChange {
  return {
    path: "src/a.ts",
    status: "M",
    staged: false,
    additions: 1,
    deletions: 1,
    submodule: null,
    ...overrides,
  };
}
