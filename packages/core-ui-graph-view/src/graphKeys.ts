import type { GitCommitNode } from "@an-dr/commits-core-protocol/git";
import { UNCOMMITTED } from "@an-dr/commits-core-ui-widgets/utils/graphConstants";

import { stepHistory, stepVisibleRow } from "./commitSelection";

/**
 * Arrow-key navigation of the commit graph: Up and Down step through the
 * visible rows, Left and Right step along history to a parent or a child,
 * preferring the checked-out branch's line. The uncommitted row counts as the
 * child of the checked-out commit.
 */

/** What the keys read from and ask of the view. */
export interface GraphKeyContext {
  /** Visible rows top to bottom: UNCOMMITTED for the uncommitted row, else the commit hash. */
  visibleRowKeys(): string[];
  /** The row the keys move from: UNCOMMITTED, the selection's anchor, or null. */
  activeKey(): string | null;
  commits(): readonly GitCommitNode[];
  commitHead(): string | null;
  selectOnly(hash: string): void;
  /** Opens the uncommitted row and scrolls it into view. */
  showWorkingTree(): void;
}

export function registerGraphKeys(context: GraphKeyContext) {
  document.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !graphTakesKeys(e.target as HTMLElement | null)) {
      return;
    }
    let moved = false;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      moved = moveByRow(context, e.key === "ArrowUp" ? -1 : 1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      moved = moveAlongHistory(context, e.key === "ArrowLeft" ? "parent" : "child");
    }
    if (moved) {
      e.preventDefault();
    }
  });
}

/**
 * Whether a graph key should move the selection: not while focus is in an
 * input, or while a menu, dialog, or modal overlay of the page or its host is open.
 */
function graphTakesKeys(target: HTMLElement | null): boolean {
  if (
    target !== null &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  ) {
    return false;
  }
  return (
    document.querySelector(
      '#ncdOverlay, #dialog.active, #contextMenu.active, .dropdown.dropdownOpen, [aria-modal="true"]:not([hidden]), dialog[open]'
    ) === null
  );
}

function moveByRow(context: GraphKeyContext, delta: -1 | 1): boolean {
  const next = stepVisibleRow(context.visibleRowKeys(), context.activeKey(), delta);
  if (next === null) {
    return false;
  }
  if (next === UNCOMMITTED) {
    context.showWorkingTree();
  } else {
    context.selectOnly(next);
  }
  return true;
}

function moveAlongHistory(context: GraphKeyContext, direction: "parent" | "child"): boolean {
  const active = context.activeKey();
  const head = context.commitHead();
  if (active === null) {
    return false;
  }
  if (active === UNCOMMITTED) {
    if (direction === "child" || head === null) {
      return false;
    }
    context.selectOnly(head);
    return true;
  }
  const next = stepHistory(context.commits(), active, head, direction);
  if (next !== null) {
    context.selectOnly(next);
    return true;
  }
  if (direction === "child" && active === head && context.visibleRowKeys()[0] === UNCOMMITTED) {
    context.showWorkingTree();
    return true;
  }
  return false;
}
