/**
 * The commit table's optional columns: whether each is shown, and the header's
 * right-click menu that toggles them. The choice is a setting, so a toggle is
 * saved by the host and comes back through the settings like any other.
 */
import { showContextMenu } from "@an-dr/commits-core-ui-widgets/contextMenu";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { COMMIT_TABLE_COLUMNS, type CommitTableColumn } from "@an-dr/commits-core-protocol/types";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

export function isColumnVisible(column: CommitTableColumn): boolean {
  return viewState.columnVisibility[column] !== false;
}

function columnLabel(column: CommitTableColumn): string {
  return column === "Diff" ? l10n.diff : column === "Committed" ? l10n.dev : l10n.id;
}

function toggleColumn(column: CommitTableColumn, rerender: () => void): void {
  const visibility = {
    Diff: isColumnVisible("Diff"),
    Committed: isColumnVisible("Committed"),
    ID: isColumnVisible("ID")
  };
  visibility[column] = !visibility[column];
  // Shown at once; the saved setting arrives later and agrees with it.
  viewState.columnVisibility = visibility;
  rerender();
  sendMessage({ command: "setColumnVisibility", visibility });
}

/** Opens the column menu when the table's header row is right-clicked. */
export function registerColumnChooser(table: HTMLElement, rerender: () => void): void {
  table.addEventListener("contextmenu", (e: MouseEvent) => {
    const header = (<Element>e.target).closest<HTMLElement>("#tableColHeaders");
    if (header === null) {
      return;
    }
    e.stopPropagation();
    showContextMenu(
      e,
      COMMIT_TABLE_COLUMNS.map((column) => ({
        title: `${isColumnVisible(column) ? "✓ " : "   "}${columnLabel(column)}`,
        onClick: () => toggleColumn(column, rerender)
      })),
      header
    );
  });
}
