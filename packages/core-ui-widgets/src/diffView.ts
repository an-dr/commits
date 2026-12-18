/**
 * The file diff shared by the main window and the Review view: unified,
 * side-by-side and raw modes, syntax highlighting, compact folding, change
 * navigation -- plus what a review needs on top of it:
 *
 * - each folded run of unchanged lines expands on click, in place;
 * - new-side line numbers are clickable, for picking the lines a comment is on;
 * - a caller-supplied block (a comment thread, the comment editor) can follow
 *   any new-side line, and in side-by-side mode an invisible copy holds the
 *   other pane at the same height, so both columns stay aligned.
 *
 * The view renders to a string and reads its clicks by event delegation, so a
 * caller that redraws its whole page, like the Review view, can embed it.
 */
import { markRanges, wordChanges, type CharRange } from "./wordDiff";
import {
  buildUnifiedRows,
  compactRows,
  pairSideBySideRows,
  parseUnifiedDiffHunks,
  renderRawView,
  toDisplayLines,
  type DiffRow,
  type FullDiffData,
  type FullDiffViewMode,
  type SideBySideCell,
  type SideBySideRow,
  type SpacerRow
} from "./fullDiffRender";
import { highlightLines, languageForPath } from "./syntaxHighlight";
import { escapeHtml } from "./utils/html";
import { l10n } from "./strings";

/** One file's two sides and the rows that compare them. */
export interface DiffModel {
  path: string;
  oldLines: readonly string[];
  newLines: readonly string[];
  rows: readonly DiffRow[];
  /** Git's own diff text, for raw mode; absent where the rows were computed in the page. */
  raw?: string;
}

/** What the reader chose; kept by the caller across renders. */
export interface DiffViewState {
  mode: FullDiffViewMode;
  compact: boolean;
  /** Folded runs the reader expanded, by the index of their first row. */
  expanded: Set<number>;
}

/** The review layer. Without it the view is a plain diff. */
export interface DiffAnnotations {
  /** Makes new-side line numbers clickable (`data-diff-line`). */
  selectable: boolean;
  /** The selected new-side lines, highlighted. */
  selection: { start: number; end: number } | null;
  /** Lines touched by an open comment, marked in the gutter. */
  commented: ReadonlySet<number>;
  /** Markup placed after a new-side line, or "" for none. */
  after(newLine: number): string;
}

export function newDiffViewState(mode: FullDiffViewMode = "unified", compact = true): DiffViewState {
  return { mode, compact, expanded: new Set() };
}

/** A model from the main window's diff data: Git's hunks over both file versions. */
export function modelFromFullDiff(path: string, data: FullDiffData): DiffModel | null {
  if (data.diff === null) {
    return null;
  }
  const oldLines = toDisplayLines(data.oldExists ? data.oldContent : null);
  const newLines = toDisplayLines(data.newExists ? data.newContent : null);
  return { path, oldLines, newLines, rows: buildUnifiedRows(oldLines, newLines, parseUnifiedDiffHunks(data.diff)), raw: data.diff };
}

/** Rows from a line diff computed in the page (the Review view's `lineDiff`). */
export function rowsFromLineDiff(rows: readonly { kind: "same" | "add" | "del"; oldLine?: number; newLine?: number; text: string }[]): DiffRow[] {
  return rows.map((row) => ({
    kind: row.kind === "same" ? "context" : row.kind === "add" ? "added" : "removed",
    oldNum: row.oldLine === undefined ? "" : String(row.oldLine),
    newNum: row.newLine === undefined ? "" : String(row.newLine),
    content: row.text,
    changed: row.kind !== "same"
  }));
}

/** A folded run, remembering where it starts so it can be expanded. */
interface Fold extends SpacerRow {
  start: number;
  hidden: DiffRow[];
}

/**
 * Compact folding with expandable runs: `compactRows` decides where the folds
 * fall, and a fold the reader expanded is put back as its rows.
 */
function foldRows(rows: readonly DiffRow[], state: DiffViewState): (DiffRow | Fold)[] {
  const indexed = rows.map((row, index) => ({ ...row, index }));
  const compacted = compactRows(indexed, state.compact);
  const output: (DiffRow | Fold)[] = [];
  for (let i = 0; i < compacted.length; i++) {
    const item = compacted[i];
    if (!("spacer" in item)) {
      output.push(item);
      continue;
    }
    const previous = compacted[i - 1] as { index: number } | undefined;
    const start = previous === undefined ? 0 : previous.index + 1;
    const hidden = rows.slice(start, start + item.spacer);
    if (state.expanded.has(start)) {
      output.push(...hidden);
    } else {
      output.push({ spacer: item.spacer, start, hidden });
    }
  }
  return output;
}

function isFold<T extends object>(row: T | Fold): row is Fold {
  return "spacer" in row;
}

/** Marks the first row of each changed run, for the panel's change navigation. */
function navClass(rows: readonly (DiffRow | Fold)[], index: number): string {
  const row = rows[index];
  if (isFold(row) || !row.changed) {
    return "";
  }
  const previous = rows[index - 1];
  return previous !== undefined && !isFold(previous) && previous.changed ? "" : " diffChangedBlock";
}

function foldHtml(fold: Fold, columns: 1 | 2): string {
  const label = escapeHtml(l10n.fullDiffFoldedLines.replace("{0}", String(fold.spacer)));
  return (
    `<div class="diffRow diffSpacer diffExpandable" data-diff-expand="${fold.start}" title="${escapeHtml(l10n.diffExpand)}">` +
    `<span class="diffLnOld"></span>${columns === 2 ? '<span class="diffLnNew"></span>' : ""}` +
    `<span class="diffLnSep"></span><span class="diffRowContent">⋯ ${label}</span></div>`
  );
}

function lineMarkup(side: readonly string[] | null, num: string, content: string): string {
  return (num === "" ? undefined : side?.[parseInt(num) - 1]) ?? escapeHtml(content);
}

/** The new-side line number cell: a button when lines can be selected. */
function newNumHtml(num: string, annotations: DiffAnnotations | null, className: string): string {
  if (num === "" || annotations === null || !annotations.selectable) {
    return `<span class="${className}">${num}</span>`;
  }
  const marked = annotations.commented.has(parseInt(num)) ? " diffCommented" : "";
  return `<span class="${className} diffLnPick${marked}" data-diff-line="${num}" title="${escapeHtml(l10n.reviewSelectLine)}">${num}</span>`;
}

function selectedClass(num: string, annotations: DiffAnnotations | null): string {
  const selection = annotations?.selection;
  if (selection == null || num === "") {
    return "";
  }
  const line = parseInt(num);
  return line >= selection.start && line <= selection.end ? " diffSelected" : "";
}

function afterHtml(num: string, annotations: DiffAnnotations | null): string {
  if (num === "" || annotations === null) {
    return "";
  }
  const html = annotations.after(parseInt(num));
  return html === "" ? "" : `<div class="diffAnnotation">${html}</div>`;
}

/**
 * The changed words of each changed row, keyed by row: each removal is paired
 * with the addition at the same place in the run that follows it, as side by side does.
 */
function unifiedWordRanges(rows: readonly (DiffRow | Fold)[]): Map<DiffRow, CharRange[]> {
  const marks = new Map<DiffRow, CharRange[]>();
  for (let i = 0; i < rows.length;) {
    const row = rows[i];
    if (isFold(row) || !row.changed) {
      i++;
      continue;
    }
    const removed: DiffRow[] = [];
    const added: DiffRow[] = [];
    for (; i < rows.length; i++) {
      const next = rows[i];
      if (isFold(next) || !next.changed) {
        break;
      }
      (next.kind === "removed" ? removed : added).push(next);
    }
    for (let j = 0; j < Math.min(removed.length, added.length); j++) {
      const changes = wordChanges(removed[j].content, added[j].content);
      if (changes !== null) {
        marks.set(removed[j], changes.old);
        marks.set(added[j], changes.new);
      }
    }
  }
  return marks;
}

function renderUnified(rows: readonly (DiffRow | Fold)[], sides: { old: readonly string[] | null; new: readonly string[] | null }, annotations: DiffAnnotations | null): string {
  const words = unifiedWordRanges(rows);
  let html = '<div class="diffFullView">';
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (isFold(row)) {
      html += foldHtml(row, 2);
      continue;
    }
    const kind = row.changed ? `diffChanged diff${row.kind === "added" ? "Added" : "Removed"}` : "diffContext";
    const markup = row.kind === "removed" ? lineMarkup(sides.old, row.oldNum, row.content) : lineMarkup(sides.new, row.newNum, row.content);
    const content = markRanges(markup, words.get(row) ?? []);
    html +=
      `<div class="diffRow ${kind}${navClass(rows, i)}${selectedClass(row.newNum, annotations)}">` +
      `<span class="diffLnOld">${row.oldNum}</span>${newNumHtml(row.newNum, annotations, "diffLnNew")}` +
      `<span class="diffLnSep">│</span><span class="diffRowContent">${content}</span></div>` +
      afterHtml(row.newNum, annotations);
  }
  return html + "</div>";
}

/** Side-by-side rows, keeping each fold and the review blocks it carries. */
function pairRows(rows: readonly (DiffRow | Fold)[]): (SideBySideRow | Fold)[] {
  const output: (SideBySideRow | Fold)[] = [];
  let run: DiffRow[] = [];
  const flush = () => {
    output.push(...pairSideBySideRows(run));
    run = [];
  };
  for (const row of rows) {
    if (isFold(row)) {
      flush();
      output.push(row);
    } else {
      run.push(row);
    }
  }
  flush();
  return output;
}

function sideCell(cell: SideBySideCell | null, side: readonly string[] | null, changed: boolean, changedClass: string, nav: string, annotations: DiffAnnotations | null, words: readonly CharRange[] = []): string {
  if (cell === null) {
    return `<div class="diffSbsRow diffSbsPlaceholder${nav}"></div>`;
  }
  const kind = changed ? `diffChanged ${changedClass}${nav}` : "diffContext";
  const num = annotations === null ? `<span class="diffLnOld">${cell.num}</span>` : newNumHtml(cell.num, annotations, "diffLnOld");
  return (
    `<div class="diffSbsRow ${kind}${selectedClass(annotations === null ? "" : cell.num, annotations)}">${num}` +
    `<span class="diffRowContent">${markRanges(lineMarkup(side, cell.num, cell.content), words)}</span></div>`
  );
}

function renderSideBySide(rows: readonly (SideBySideRow | Fold)[], sides: { old: readonly string[] | null; new: readonly string[] | null }, annotations: DiffAnnotations | null): string {
  let left = "";
  let right = "";
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (isFold(row)) {
      const html = foldHtml(row, 1);
      left += html;
      right += html;
      continue;
    }
    const previous = rows[i - 1];
    const nav = row.changed && (previous === undefined || isFold(previous) || !previous.changed) ? " diffChangedBlock" : "";
    const modified = row.changed && row.left !== null && row.right !== null;
    const words = row.changed && row.left !== null && row.right !== null ? wordChanges(row.left.content, row.right.content) : null;
    left += sideCell(row.left, sides.old, row.changed, modified ? "diffModified" : "diffRemoved", nav, null, words?.old);
    right += sideCell(row.right, sides.new, row.changed, modified ? "diffModified" : "diffAdded", "", annotations, words?.new);
    const after = afterHtml(row.right?.num ?? "", annotations);
    if (after !== "") {
      // The old pane gets the same block, hidden, so the rows below line up.
      right += after;
      left += after.replace('class="diffAnnotation"', 'class="diffAnnotation diffAnnotationGhost" aria-hidden="true" inert');
    }
  }
  return `<div class="diffSbsContainer"><div class="diffSbsPane diffSbsPaneOld">${left}</div><div class="diffSbsPane diffSbsPaneNew">${right}</div></div>`;
}

/** Renders one file. `annotations` is null for a plain diff, as in the main window. */
export function renderDiffView(model: DiffModel | null, state: DiffViewState, annotations: DiffAnnotations | null = null): string {
  if (model === null) {
    return `<div class="fullDiffMessage">${escapeHtml(l10n.fullDiffUnableToLoad)}</div>`;
  }
  const language = languageForPath(model.path);
  // Raw mode shows Git's text, which carries no file line numbers to comment on.
  if (state.mode === "raw" && model.raw !== undefined) {
    return model.raw === "" ? `<div class="fullDiffMessage">${escapeHtml(l10n.fullDiffNoChanges)}</div>` : renderRawView(model.raw, language);
  }
  if (model.rows.length === 0) {
    return `<div class="fullDiffMessage">${escapeHtml(l10n.fullDiffNoChanges)}</div>`;
  }
  const sides = { old: highlightLines(model.oldLines, language), new: highlightLines(model.newLines, language) };
  const rows = foldRows(model.rows, state);
  // A file that exists on only one side (added or deleted) has nothing to
  // compare against; show it in one full-width pane instead of an empty half.
  const oneSided =
    model.rows.every((row) => row.kind === "added") ||
    model.rows.every((row) => row.kind === "removed");
  const useSplit = state.mode === "sideBySide" && !oneSided;
  return '<div class="diffView">' + (useSplit ? renderSideBySide(pairRows(rows), sides, annotations) : renderUnified(rows, sides, annotations)) + "</div>";
}

/**
 * Handles a click inside a rendered view. Returns "redraw" after expanding a
 * fold, the clicked line for a line number, or null when the click was not
 * the view's own.
 */
export function handleDiffViewClick(e: MouseEvent, state: DiffViewState): "redraw" | { line: number; extend: boolean } | null {
  const target = e.target as HTMLElement;
  const fold = target.closest<HTMLElement>("[data-diff-expand]");
  if (fold !== null) {
    state.expanded.add(Number(fold.dataset.diffExpand));
    return "redraw";
  }
  const line = target.closest<HTMLElement>("[data-diff-line]");
  if (line !== null) {
    return { line: Number(line.dataset.diffLine), extend: e.shiftKey };
  }
  return null;
}

/** Keeps the two side-by-side panes scrolled together; call after each render. */
export function syncSideBySidePanes(container: HTMLElement): void {
  const panes = Array.from(container.querySelectorAll<HTMLElement>(".diffSbsPane"));
  if (panes.length !== 2) {
    return;
  }
  let syncing = false;
  panes.forEach((pane, index) =>
    pane.addEventListener("scroll", () => {
      if (syncing) {
        return;
      }
      syncing = true;
      panes[1 - index].scrollTop = pane.scrollTop;
      panes[1 - index].scrollLeft = pane.scrollLeft;
      syncing = false;
    })
  );
}
