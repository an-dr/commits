/**
 * A line diff between two versions of a file, for the Review view. The view
 * gets both versions whole (ADR-027), so it can show the changes alone or the
 * whole file with the changes marked, and comment on any line of the new side.
 */

export interface DiffRow {
  kind: "same" | "add" | "del";
  /** Line number in the old version, counted from 1; absent for an added line. */
  oldLine?: number;
  /** Line number in the new version, counted from 1; absent for a deleted line. */
  newLine?: number;
  text: string;
}

/** Above this many lines on either side, the diff falls back to replacing the whole file. */
const MAX_DIFF_LINES = 20_000;

/**
 * Diffs two line lists with Myers' algorithm, so the result is a shortest
 * edit script: unchanged lines stay paired, as a reader expects. Very large
 * inputs are shown as a full replacement rather than stalling the view.
 */
export function lineDiff(oldLines: readonly string[], newLines: readonly string[]): DiffRow[] {
  if (oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) {
    return [
      ...oldLines.map((text, i): DiffRow => ({ kind: "del", oldLine: i + 1, text })),
      ...newLines.map((text, i): DiffRow => ({ kind: "add", newLine: i + 1, text }))
    ];
  }
  const n = oldLines.length;
  const m = newLines.length;
  const max = n + m;
  const offset = max + 1;
  const frontier = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = false;
  for (let d = 0; d <= max && !found; d++) {
    trace.push(frontier.slice());
    for (let k = -d; k <= d; k += 2) {
      let x =
        k === -d || (k !== d && frontier[offset + k - 1] < frontier[offset + k + 1])
          ? frontier[offset + k + 1]
          : frontier[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && oldLines[x] === newLines[y]) {
        x++;
        y++;
      }
      frontier[offset + k] = x;
      if (x >= n && y >= m) {
        found = true;
        break;
      }
    }
  }
  // Walk the trace backwards to recover the edit script.
  const rows: DiffRow[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d >= 0; d--) {
    const v = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : v[offset + prevK];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      rows.push({ kind: "same", oldLine: x, newLine: y, text: newLines[y - 1] });
      x--;
      y--;
    }
    if (d === 0) break;
    if (x === prevX) {
      rows.push({ kind: "add", newLine: y, text: newLines[y - 1] });
      y--;
    } else {
      rows.push({ kind: "del", oldLine: x, text: oldLines[x - 1] });
      x--;
    }
  }
  return rows.reverse();
}

/** The new-side line numbers the diff changed, to tell outside-diff comments apart. */
export function changedNewLines(rows: readonly DiffRow[]): Set<number> {
  return new Set(rows.filter((row) => row.kind === "add" && row.newLine !== undefined).map((row) => row.newLine!));
}
