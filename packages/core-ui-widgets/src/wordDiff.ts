/**
 * Word-level changes inside a pair of changed lines: which characters of the
 * removed line and of the added line differ, and markup that marks them.
 *
 * Lines are compared word by word, so a renamed variable marks the name and
 * not each changed letter. Lines that share too little are not marked: the
 * whole-line colour already says they differ.
 */

/** A half-open range of characters, `[start, end)`, in a line's text. */
export interface CharRange {
  start: number;
  end: number;
}

export interface WordChanges {
  old: CharRange[];
  new: CharRange[];
}

/** Lines with more words than this are not compared, to keep rendering fast. */
const MAX_TOKENS = 400;

/** Below this share of unchanged text, two lines count as unrelated. */
const MIN_SHARED = 1 / 3;

const TOKEN = /\w+|\s+|[^\w\s]/g;

function tokenize(text: string): string[] {
  return text.match(TOKEN) ?? [];
}

/** Marks for each token whether it is part of the longest common subsequence. */
function commonTokens(a: readonly string[], b: readonly string[]): [boolean[], boolean[]] {
  const lengths: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const inA = new Array<boolean>(a.length).fill(false);
  const inB = new Array<boolean>(b.length).fill(false);
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      inA[i++] = true;
      inB[j++] = true;
    } else if (lengths[i + 1][j] >= lengths[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return [inA, inB];
}

/**
 * Character ranges of the tokens not in common. Whitespace between two changed
 * tokens joins them, so `a b` → `c d` marks one range, not two.
 */
function changedRanges(tokens: readonly string[], common: readonly boolean[]): CharRange[] {
  const ranges: CharRange[] = [];
  let offset = 0;
  for (let k = 0; k < tokens.length; k++) {
    const start = offset;
    offset += tokens[k].length;
    if (common[k]) {
      continue;
    }
    const last = ranges[ranges.length - 1];
    const gap = last === undefined ? "" : tokens.slice(0, k).join("").slice(last.end);
    if (last !== undefined && (last.end === start || /^\s+$/.test(gap))) {
      last.end = offset;
    } else {
      ranges.push({ start, end: offset });
    }
  }
  return ranges;
}

function shared(tokens: readonly string[], common: readonly boolean[]): number {
  return tokens.reduce((sum, token, k) => sum + (common[k] ? token.length : 0), 0);
}

/** The changed words of a removed and an added line, or null when they should not be marked. */
export function wordChanges(oldText: string, newText: string): WordChanges | null {
  if (oldText === newText) {
    return null;
  }
  const a = tokenize(oldText);
  const b = tokenize(newText);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) {
    return null;
  }
  const [inA, inB] = commonTokens(a, b);
  const total = Math.max(oldText.length, newText.length);
  if (total === 0 || shared(a, inA) / total < MIN_SHARED) {
    return null;
  }
  return { old: changedRanges(a, inA), new: changedRanges(b, inB) };
}

/**
 * Wraps the characters of `ranges` in `<span class="diffWord">`, counting only
 * the text of `html`: tags stay as they are, an entity counts as one character,
 * and a mark is closed before each tag and reopened after it.
 */
export function markRanges(html: string, ranges: readonly CharRange[]): string {
  if (ranges.length === 0) {
    return html;
  }
  let out = "";
  let pos = 0;
  let range = 0;
  let open = false;
  const inside = () => range < ranges.length && pos >= ranges[range].start && pos < ranges[range].end;
  for (let i = 0; i < html.length;) {
    if (html[i] === "<") {
      const close = html.indexOf(">", i);
      const end = close < 0 ? html.length : close + 1;
      if (open) {
        out += "</span>";
        open = false;
      }
      out += html.slice(i, end);
      i = end;
      continue;
    }
    let char = html[i];
    if (char === "&") {
      const semi = html.indexOf(";", i);
      if (semi > i && semi - i <= 10) {
        char = html.slice(i, semi + 1);
      }
    }
    while (range < ranges.length && pos >= ranges[range].end) {
      range++;
    }
    const mark = inside();
    if (mark && !open) {
      out += '<span class="diffWord">';
      open = true;
    } else if (!mark && open) {
      out += "</span>";
      open = false;
    }
    out += char;
    i += char.length;
    pos++;
  }
  return open ? out + "</span>" : out;
}
