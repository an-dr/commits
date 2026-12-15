import type { GitResetMode } from "@an-dr/commits-core-protocol/git";
import { showContextMenu } from "@an-dr/commits-core-ui-widgets/contextMenu";
import {
  showCheckboxDialog,
  showConfirmationDialog,
  showFormDialog,
  showSelectDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import {
  dropActionsFor,
  parseDraggedRef,
  readDraggedRef,
  REF_DRAG_MIME,
  serializeDraggedRef,
  type DraggedRef,
  type DropActionKind
} from "@an-dr/commits-core-ui-widgets/dragDrop";
import { abbrevCommit, ELLIPSIS } from "@an-dr/commits-core-ui-widgets/utils/git";
import { UNCOMMITTED } from "@an-dr/commits-core-ui-widgets/utils/graphConstants";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { escapeHtml, unescapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

/** What a drop needs to know about the view it happens in. */
export interface RefDropContext {
  /** The repository a dropped ref's action runs in. */
  repo(): string;
  /** The checked-out branch, which decides what a dropped branch can do. */
  branchHead(): string | null;
}

/**
 * Wires dragging a branch or tag badge from one commit row onto another.
 *
 * The badge carries the ref, the row under the pointer is highlighted while
 * it hovers, and the drop opens a menu rather than acting: a ref landing on
 * a commit is ambiguous -- a branch could move, reset or rebase there -- so
 * the user still says which, and every choice confirms before Git runs.
 *
 * Delegated to the table once: a re-render replaces every row mid-drag, and a
 * listener re-attached under the pointer would never see the dragend that
 * clears the highlight.
 */
export function registerRefDragAndDrop(table: HTMLElement, context: RefDropContext): void {
  new RefDragAndDrop(table, context);
}

class RefDragAndDrop {
  private dropTarget: HTMLElement | null = null;

  public constructor(
    private readonly table: HTMLElement,
    private readonly context: RefDropContext
  ) {
    this.table.addEventListener("dragstart", (e: DragEvent) => {
      const badge = (<Element>e.target).closest<HTMLElement>("[data-drag-ref-type]");
      if (badge === null || e.dataTransfer === null) {
        return;
      }
      const name = badge.dataset.dragRefName;
      const ref = readDraggedRef({
        dragRefType: badge.dataset.dragRefType,
        dragRefName: name === undefined ? undefined : unescapeHtml(name),
        tagtype: badge.dataset.tagtype
      });
      if (ref === null) {
        return;
      }
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData(REF_DRAG_MIME, serializeDraggedRef(ref));
      // So a drop outside the graph -- an editor, a terminal -- pastes the
      // ref's name instead of nothing.
      e.dataTransfer.setData("text/plain", ref.name);
    });

    this.table.addEventListener("dragend", () => this.clearCommitDropTarget());

    this.table.addEventListener("dragover", (e: DragEvent) => {
      // The payload itself is unreadable until the drop, by design: only the
      // list of types is exposed while the drag is in flight, and that is
      // enough to know this drag is one of ours.
      if (e.dataTransfer === null || !e.dataTransfer.types.includes(REF_DRAG_MIME)) {
        return;
      }
      const row = this.dropTargetRow(e);
      if (row === null) {
        return;
      }
      // Without this the drop never fires: the default is to reject it.
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      this.setCommitDropTarget(row);
    });

    this.table.addEventListener("dragleave", (e: DragEvent) => {
      const row = this.dropTargetRow(e);
      // Moving between cells of the same row leaves it without leaving it, so
      // the highlight only clears once the pointer is outside the row itself.
      if (row !== null && row === this.dropTarget && !row.contains(<Node>e.relatedTarget)) {
        this.clearCommitDropTarget();
      }
    });

    this.table.addEventListener("drop", (e: DragEvent) => {
      const row = this.dropTargetRow(e);
      this.clearCommitDropTarget();
      if (e.dataTransfer === null || row === null) {
        return;
      }
      const ref = parseDraggedRef(e.dataTransfer.getData(REF_DRAG_MIME));
      const hash = row.dataset.hash;
      if (ref === null || hash === undefined || hash === UNCOMMITTED) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.showDroppedRefMenu(ref, hash, row, e);
    });
  }

  /** The commit row a drag event is over, or null when it is over none. */
  private dropTargetRow(e: DragEvent): HTMLElement | null {
    return e.target === null ? null : (<Element>e.target).closest<HTMLElement>("tr.commit");
  }

  private setCommitDropTarget(row: HTMLElement) {
    if (this.dropTarget === row) {
      return;
    }
    this.clearCommitDropTarget();
    this.dropTarget = row;
    row.classList.add("dropTarget");
  }

  private clearCommitDropTarget() {
    if (this.dropTarget !== null) {
      this.dropTarget.classList.remove("dropTarget");
      this.dropTarget = null;
    }
  }

  /** Offers what the dropped ref can do to the commit it landed on. */
  private showDroppedRefMenu(ref: DraggedRef, hash: string, row: HTMLElement, e: DragEvent) {
    const kinds = dropActionsFor(ref, { currentBranch: this.context.branchHead() });
    if (kinds.length === 0) {
      return;
    }
    const refName = escapeHtml(ref.name);
    const target = abbrevCommit(hash);
    const titles: Record<DropActionKind, string> = {
      moveBranch: l10n.dropMoveBranch.replace("{0}", refName).replace("{1}", target),
      resetHead: l10n.dropResetHead.replace("{0}", refName).replace("{1}", target),
      rebase: l10n.dropRebase.replace("{0}", refName).replace("{1}", target),
      moveTag: l10n.dropMoveTag.replace("{0}", refName).replace("{1}", target)
    };
    // A DragEvent is a MouseEvent, so the menu opens at the drop point.
    showContextMenu(
      e,
      kinds.map((kind) => ({
        title: titles[kind] + ELLIPSIS,
        onClick: () => this.runDropAction(kind, ref, hash, row)
      })),
      row
    );
  }

  /** Confirms the chosen drop action, then asks the host to run it. */
  private runDropAction(kind: DropActionKind, ref: DraggedRef, hash: string, row: HTMLElement) {
    const refName = "<b><i>" + escapeHtml(ref.name) + "</i></b>";
    const target = "<b><i>" + abbrevCommit(hash) + "</i></b>";
    switch (kind) {
      case "moveBranch":
        showConfirmationDialog(
          l10n.dialogMoveBranchConfirm.replace("{0}", refName).replace("{1}", target),
          () =>
            sendMessage({
              command: "createBranch",
              repo: this.context.repo(),
              branchName: ref.name,
              commitHash: hash,
              // The branch exists already -- moving it is the whole point --
              // so Git only obeys when told to overwrite it.
              force: true
            }),
          row
        );
        return;
      case "resetHead":
        showSelectDialog(
          l10n.dialogResetConfirm.replace("{0}", refName).replace("{1}", target),
          "mixed",
          [
            { name: l10n.dialogResetSoft, value: "soft" },
            { name: l10n.dialogResetMixed, value: "mixed" },
            { name: l10n.dialogResetHard, value: "hard" }
          ],
          l10n.dialogYesReset,
          (mode) =>
            sendMessage({
              command: "resetToCommit",
              repo: this.context.repo(),
              commitHash: hash,
              resetMode: <GitResetMode>mode
            }),
          row
        );
        return;
      case "rebase":
        showCheckboxDialog(
          l10n.dialogRebaseConfirm.replace("{0}", refName).replace("{1}", target),
          l10n.dialogRebaseIgnoreDate,
          false,
          l10n.dialogYesRebase,
          (ignoreDate) =>
            sendMessage({
              command: "rebase",
              repo: this.context.repo(),
              commitHash: hash,
              ignoreDate: ignoreDate
            }),
          row
        );
        return;
      case "moveTag":
        // The graph's refs carry no tag type, so an existing tag's kind is
        // only known when the badge was rendered with it. The form asks for it
        // rather than guessing: forcing the wrong kind would silently replace
        // an annotated tag object with a plain ref.
        showFormDialog(
          l10n.dialogMoveTagTitle.replace("{0}", refName).replace("{1}", target),
          [
            {
              type: "select",
              name: l10n.dialogAddTagType,
              default: ref.tagType ?? "annotated",
              options: [
                { name: l10n.dialogAddTagTypeAnnotated, value: "annotated" },
                { name: l10n.dialogAddTagTypeLightweight, value: "lightweight" }
              ]
            },
            {
              type: "text",
              name: l10n.dialogAddTagMessage,
              default: "",
              placeholder: l10n.dialogAddTagOptional
            }
          ],
          l10n.dialogMoveTagSubmit,
          (values) =>
            sendMessage({
              command: "addTag",
              repo: this.context.repo(),
              tagName: ref.name,
              commitHash: hash,
              lightweight: values[0] === "lightweight",
              message: values[1],
              force: true
            }),
          row
        );
        return;
    }
  }
}
