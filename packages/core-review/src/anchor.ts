/**
 * Placing a comment on lines and finding those lines again in another version
 * of the file. A thread keeps the text of its lines (ADR-018), so finding them
 * needs only the two texts, never the commits in between.
 */

/** The text of lines `startLine`..`endLine` (counted from 1), clamped to the file. */
export function captureAnchor(lines: readonly string[], startLine: number, endLine: number): string[] {
  const from = Math.max(1, startLine);
  const to = Math.min(lines.length, endLine);
  return lines.slice(from - 1, to);
}

/**
 * Finds `anchorText` as consecutive lines of `lines`. Trailing whitespace is
 * ignored, so a re-indented line end or a CRLF change does not lose a comment.
 * When the block occurs more than once, the occurrence nearest to `nearLine`
 * wins, so a comment on one of several identical lines stays on the right one
 * while nothing above it moved.
 *
 * Returns the new line range, counted from 1, or null when the block is gone.
 */
export function locateAnchor(
  anchorText: readonly string[],
  lines: readonly string[],
  nearLine: number
): { startLine: number; endLine: number } | null {
  if (anchorText.length === 0 || anchorText.length > lines.length) return null;
  const wanted = anchorText.map(normalise);
  const have = lines.map(normalise);
  let best: number | null = null;
  for (let start = 0; start + wanted.length <= have.length; start++) {
    let match = true;
    for (let offset = 0; offset < wanted.length; offset++) {
      if (have[start + offset] !== wanted[offset]) {
        match = false;
        break;
      }
    }
    if (match && (best === null || Math.abs(start + 1 - nearLine) < Math.abs(best + 1 - nearLine))) {
      best = start;
    }
  }
  return best === null ? null : { startLine: best + 1, endLine: best + wanted.length };
}

/** Splits file content into lines the way the diff panel numbers them. */
export function splitLines(content: string): string[] {
  const lines = content.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function normalise(line: string): string {
  return line.replace(/\s+$/, "");
}
