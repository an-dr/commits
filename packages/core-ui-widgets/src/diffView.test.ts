import { beforeAll, describe, expect, it } from "vitest";
import {
  type DiffAnnotations,
  type DiffModel,
  handleDiffViewClick,
  modelFromFullDiff,
  newDiffViewState,
  renderDiffView,
  rowsFromLineDiff
} from "./diffView";
import { setLocalizedStrings } from "./strings";
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";

/** Answers every string lookup with its own key, so a test can assert on it. */
const l10nStub = new Proxy({}, { get: (_target, key) => String(key) });

beforeAll(() => {
  setLocalizedStrings(l10nStub as LocalizedStrings);
});

const oldLines = Array.from({ length: 20 }, (_, i) => "line " + (i + 1));
const newLines = oldLines.map((line, i) => (i === 9 ? "changed" : line));
const model: DiffModel = modelFromFullDiff("a.txt", {
  diff: "@@ -10 +10 @@\n-line 10\n+changed\n",
  oldContent: oldLines.join("\n") + "\n",
  newContent: newLines.join("\n") + "\n",
  oldExists: true,
  newExists: true
})!;

function annotations(after: (line: number) => string = () => ""): DiffAnnotations {
  return { selectable: true, selection: { start: 10, end: 10 }, commented: new Set([10]), after };
}

describe("renderDiffView", () => {
  it("folds unchanged runs into expandable rows named by their first row", () => {
    const html = renderDiffView(model, newDiffViewState("unified", true));
    // Two lines of context stay at the file's start and around the change.
    expect(html.match(/data-diff-expand="(\d+)"/g)).toEqual(['data-diff-expand="2"', 'data-diff-expand="13"']);
    expect(html).toContain(">line 1<");
    expect(html).not.toContain(">line 5<");
  });

  it("shows a fold's rows once it is expanded", () => {
    const state = newDiffViewState("unified", true);
    state.expanded.add(2);
    const html = renderDiffView(model, state);
    expect(html).toContain(">line 5<");
    expect(html).not.toContain('data-diff-expand="2"');
  });

  it("makes new-side numbers pickable and marks the selection and commented lines", () => {
    const html = renderDiffView(model, newDiffViewState("unified", false), annotations());
    expect(html).toContain('data-diff-line="10"');
    expect(html).toContain("diffSelected");
    expect(html).toContain("diffCommented");
  });

  it("keeps a plain diff free of review markup", () => {
    const html = renderDiffView(model, newDiffViewState("unified", false));
    expect(html).not.toContain("data-diff-line");
    expect(html).not.toContain("diffAnnotation");
  });

  it("places a block after its line, mirrored hidden in the old pane side by side", () => {
    const after = (line: number) => (line === 10 ? "<b>thread</b>" : "");
    const unified = renderDiffView(model, newDiffViewState("unified", false), annotations(after));
    expect(unified.match(/<b>thread<\/b>/g)).toHaveLength(1);
    const split = renderDiffView(model, newDiffViewState("sideBySide", false), annotations(after));
    expect(split.match(/<b>thread<\/b>/g)).toHaveLength(2);
    expect(split).toContain("diffAnnotationGhost");
  });

  it("renders rows from the page's own line diff", () => {
    const rows = rowsFromLineDiff([
      { kind: "same", oldLine: 1, newLine: 1, text: "a" },
      { kind: "del", oldLine: 2, text: "b" },
      { kind: "add", newLine: 2, text: "c" }
    ]);
    expect(rows.map((r) => r.kind)).toEqual(["context", "removed", "added"]);
    expect(rows[1]).toMatchObject({ oldNum: "2", newNum: "", changed: true });
  });

  it("marks paired side-by-side changes as diffModified and pure additions/deletions as diffAdded/diffRemoved", () => {
    const split = renderDiffView(model, newDiffViewState("sideBySide", false));
    expect(split).toContain("diffModified");
    expect(split).not.toContain("diffAdded");
    expect(split).not.toContain("diffRemoved");

    const addDelModel: DiffModel = {
      path: "b.txt",
      oldLines: ["keep", "gone"],
      newLines: ["keep", "added"],
      rows: [
        { kind: "context", oldNum: "1", newNum: "1", content: "keep", changed: false },
        { kind: "removed", oldNum: "2", newNum: "", content: "gone", changed: true },
        { kind: "context", oldNum: "3", newNum: "2", content: "mid", changed: false },
        { kind: "added", oldNum: "", newNum: "3", content: "added", changed: true }
      ]
    };
    const addDelHtml = renderDiffView(addDelModel, newDiffViewState("sideBySide", false));
    expect(addDelHtml).toContain("diffRemoved");
    expect(addDelHtml).toContain("diffAdded");
    expect(addDelHtml).not.toContain("diffModified");
  });
});

describe("handleDiffViewClick", () => {
  /** A click on an element carrying one data attribute; the tests run without a DOM. */
  function click(attribute: "diffExpand" | "diffLine", value: string, shiftKey = false): MouseEvent {
    const name = attribute === "diffExpand" ? "[data-diff-expand]" : "[data-diff-line]";
    const element = { dataset: { [attribute]: value }, closest: (selector: string) => (selector === name ? element : null) };
    return { target: element, shiftKey } as unknown as MouseEvent;
  }

  it("expands the clicked fold", () => {
    const state = newDiffViewState("unified", true);
    const result = handleDiffViewClick(click("diffExpand", "13"), state);
    expect(result).toBe("redraw");
    expect(state.expanded.has(13)).toBe(true);
  });

  it("reports the clicked line, extended with Shift", () => {
    const state = newDiffViewState("unified", false);
    expect(handleDiffViewClick(click("diffLine", "10", true), state)).toEqual({ line: 10, extend: true });
  });
});

describe("word-level changes", () => {
  const pair: DiffModel = modelFromFullDiff("a.txt", {
    diff: "@@ -1 +1 @@\n-let total = a + b;\n+let total = a - b;\n",
    oldContent: "let total = a + b;\n",
    newContent: "let total = a - b;\n",
    oldExists: true,
    newExists: true
  })!;

  it("marks the changed word on both sides in unified mode", () => {
    const html = renderDiffView(pair, newDiffViewState("unified", false));
    expect(html.match(/class="diffWord">[^<]*</g)).toEqual(['class="diffWord">+<', 'class="diffWord">-<']);
  });

  it("marks the changed word on both sides in side-by-side mode", () => {
    const html = renderDiffView(pair, newDiffViewState("sideBySide", false));
    expect(html.match(/class="diffWord">[^<]*</g)).toEqual(['class="diffWord">+<', 'class="diffWord">-<']);
  });
});

describe("single-sided files and side-by-side change blocks", () => {
  it("renders an added file in one full-width pane even in side-by-side mode", () => {
    const added = modelFromFullDiff("new.ts", {
      diff: "@@ -0,0 +1,2 @@\n+const a = 1;\n+const b = 2;\n",
      oldContent: null,
      newContent: "const a = 1;\nconst b = 2;\n",
      oldExists: false,
      newExists: true
    })!;
    const html = renderDiffView(added, newDiffViewState("sideBySide", false));
    expect(html).toContain('class="diffFullView"');
    expect(html).not.toContain("diffSbsContainer");
  });

  it("renders a deleted file in one full-width pane even in side-by-side mode", () => {
    const deleted = modelFromFullDiff("old.ts", {
      diff: "@@ -1,2 +0,0 @@\n-const a = 1;\n-const b = 2;\n",
      oldContent: "const a = 1;\nconst b = 2;\n",
      newContent: null,
      oldExists: true,
      newExists: false
    })!;
    const html = renderDiffView(deleted, newDiffViewState("sideBySide", false));
    expect(html).toContain('class="diffFullView"');
    expect(html).not.toContain("diffSbsContainer");
  });

  it("marks purely added blocks in side-by-side mode for change navigation", () => {
    const model = modelFromFullDiff("a.txt", {
      diff: "@@ -1,2 +1,3 @@\n one\n+inserted\n two\n",
      oldContent: "one\ntwo\n",
      newContent: "one\ninserted\ntwo\n",
      oldExists: true,
      newExists: true
    })!;
    const html = renderDiffView(model, newDiffViewState("sideBySide", false));
    expect(html).toContain("diffSbsPlaceholder diffChangedBlock");
  });
});
