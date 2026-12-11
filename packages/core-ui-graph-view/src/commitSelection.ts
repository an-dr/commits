/** How a click asked the selection to change. */
export type SelectionGesture = "replace" | "toggle" | "range";

/**
 * Reads the gesture out of a mouse event, using the platform's own conventions:
 * Ctrl (Cmd on macOS) adds or removes one commit, Shift extends from the last
 * one touched, and a plain click replaces the selection.
 */
export function readSelectionGesture(event: MouseEvent): SelectionGesture {
  if (event.shiftKey) {
    return "range";
  }
  return event.ctrlKey || event.metaKey ? "toggle" : "replace";
}

/**
 * Picks the next visible row key when stepping Up (-1) or Down (+1) through the
 * graph. Starts at the first visible row when nothing active is visible, and
 * clamps at the top and bottom bounds.
 */
export function stepVisibleRow(
  visibleKeys: readonly string[],
  activeKey: string | null,
  delta: -1 | 1
): string | null {
  if (visibleKeys.length === 0) {
    return null;
  }
  const current = activeKey === null ? -1 : visibleKeys.indexOf(activeKey);
  if (current < 0) {
    return visibleKeys[0];
  }
  const next = Math.max(0, Math.min(visibleKeys.length - 1, current + delta));
  return visibleKeys[next];
}

/**
 * Which commits the user has picked out of the table.
 *
 * Held apart from the view so the rules stay testable without a DOM: the table
 * only asks what is selected and paints accordingly.
 */
export class CommitSelection {
  private selected = new Set<string>();
  /** Anchor a range gesture extends from; -1 before anything is picked. */
  private lastIndex = -1;

  public getSelected(): string[] {
    return [...this.selected];
  }

  public size(): number {
    return this.selected.size;
  }

  public has(hash: string): boolean {
    return this.selected.has(hash);
  }

  public clear() {
    this.selected.clear();
    this.lastIndex = -1;
  }

  /** Index of the last commit touched by a selection gesture, or -1 if none. */
  public getAnchorHash(hashes: readonly string[]): string | null {
    return this.lastIndex >= 0 ? (hashes[this.lastIndex] ?? null) : null;
  }

  /**
   * Applies a gesture and reports the resulting selection.
   * @param hashes Every commit hash in table order, so a range can be resolved.
   */
  public apply(gesture: SelectionGesture, index: number, hashes: readonly string[]): string[] {
    const hash = hashes[index];
    if (hash === undefined) {
      return this.getSelected();
    }
    switch (gesture) {
      case "replace":
        this.selected = new Set([hash]);
        break;
      case "toggle":
        if (this.selected.has(hash)) {
          this.selected.delete(hash);
        } else {
          this.selected.add(hash);
        }
        break;
      case "range": {
        // With no anchor yet a range behaves like picking that one commit.
        const from = this.lastIndex >= 0 ? this.lastIndex : index;
        for (let i = Math.min(from, index); i <= Math.max(from, index); i++) {
          if (hashes[i] !== undefined) {
            this.selected.add(hashes[i]);
          }
        }
        break;
      }
    }
    this.lastIndex = index;
    return this.getSelected();
  }

  /**
   * The two selected commits ordered oldest-first, or null unless exactly two
   * are selected. Table order runs newest-first, so the later index is older.
   */
  public getComparison(hashes: readonly string[]): { from: string; to: string } | null {
    if (this.selected.size !== 2) {
      return null;
    }
    const picked = this.getSelected();
    const first = hashes.indexOf(picked[0]);
    const second = hashes.indexOf(picked[1]);
    if (first < 0 || second < 0) {
      return null;
    }
    return first > second ? { from: picked[0], to: picked[1] } : { from: picked[1], to: picked[0] };
  }
}

/** The commit fields stepping along history needs. */
export interface HistoryNode {
  hash: string;
  parentHashes: readonly string[];
}

/**
 * Picks the commit one step along history from `activeHash`: its first parent
 * for "parent", or one of its children for "child". Among several children it
 * prefers the one on the checked-out branch's history (an ancestor of `head`,
 * or `head` itself), and otherwise the earliest, which sits lowest in the
 * newest-first `commits` list. Returns null at either end of the loaded history.
 */
export function stepHistory(
  commits: readonly HistoryNode[],
  activeHash: string,
  head: string | null,
  direction: "parent" | "child"
): string | null {
  const index = new Map(commits.map((commit, i) => [commit.hash, i]));
  const active = index.get(activeHash);
  if (active === undefined) {
    return null;
  }
  if (direction === "parent") {
    const parent = commits[active].parentHashes[0];
    return parent !== undefined && index.has(parent) ? parent : null;
  }
  const children = commits
    .slice(0, active)
    .filter((commit) => commit.parentHashes.includes(activeHash))
    .map((commit) => commit.hash);
  if (children.length === 0) {
    return null;
  }
  const onHead = head === null ? undefined : children.find((hash) => onFirstParentLine(commits, index, head, hash));
  return onHead ?? children[children.length - 1];
}

/** Whether `hash` lies on the first-parent line that starts at `from`. */
function onFirstParentLine(
  commits: readonly HistoryNode[],
  index: ReadonlyMap<string, number>,
  from: string,
  hash: string
): boolean {
  let at: string | undefined = from;
  while (at !== undefined) {
    if (at === hash) {
      return true;
    }
    const i = index.get(at);
    at = i === undefined ? undefined : commits[i].parentHashes[0];
  }
  return false;
}
