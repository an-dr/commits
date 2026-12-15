/** Shared text-scale and line-wrapping preferences for both the main diff panel and Review view. */
export const DIFF_PREFS_KEY = "commits.reviewDiff";
export const MIN_DIFF_SCALE = 0.7;
export const MAX_DIFF_SCALE = 2;
export const DIFF_SCALE_STEP = 0.1;

export interface DiffPrefs {
  /** Multiplies the editor font size. */
  scale: number;
  wrap: boolean;
}

export function clampDiffScale(scale: number): number {
  return Math.round(Math.min(MAX_DIFF_SCALE, Math.max(MIN_DIFF_SCALE, scale)) * 10) / 10;
}

export function readDiffPrefs(): DiffPrefs {
  try {
    const saved = JSON.parse(localStorage.getItem(DIFF_PREFS_KEY) ?? "{}") as { scale?: number; wrap?: boolean };
    return { scale: clampDiffScale(typeof saved.scale === "number" ? saved.scale : 1), wrap: saved.wrap === true };
  } catch {
    return { scale: 1, wrap: false };
  }
}

export function saveDiffPrefs(prefs: DiffPrefs): void {
  try {
    localStorage.setItem(DIFF_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // A page without storage starts at the default size next time.
  }
}

/** Columns a tab takes in the diff, as the stylesheet's default tab-size. */
const TAB_WIDTH = 8;

/**
 * Wrapped code reads as one line when its continuation sits under the line's
 * own indentation: each line hangs two columns in from where its code starts.
 */
export function hangWrappedLines(diff: HTMLElement): void {
  for (const content of Array.from(diff.querySelectorAll<HTMLElement>(".diffRowContent"))) {
    if (content.dataset.hang !== undefined) continue;
    const lead = /^[ \t]*/.exec(content.textContent ?? "")?.[0] ?? "";
    let columns = 0;
    for (const ch of lead) columns = ch === "\t" ? columns + TAB_WIDTH - (columns % TAB_WIDTH) : columns + 1;
    const hang = columns + 2;
    content.dataset.hang = String(hang);
    content.style.paddingLeft = hang + "ch";
    content.style.textIndent = -hang + "ch";
  }
}
