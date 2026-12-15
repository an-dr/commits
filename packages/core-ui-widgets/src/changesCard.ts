import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { renderChangesCard } from "./changesPanelRender";
import { showConfirmationDialog } from "./dialog";
import type { FileLayout } from "./fileTree";
import { escapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import { foldElement } from "./utils/motion";
import { l10n } from "./strings";

/**
 * What a host supplies to the Changes card: the things only it knows. The card
 * owns everything else, so every host shows and behaves the same.
 */
export interface ChangesCardHost {
  /** Moves one change into or out of the index, or throws it away; a discard arrives confirmed. */
  changeIndex(action: "stage" | "unstage" | "discard", change: GitWorkingTreeChange): void;
  /** Opens one change: a diff in the graph tab, the file in an editor host. */
  open(change: GitWorkingTreeChange): void;
  /** Remembers the layout the user switched to. */
  layoutChanged(layout: FileLayout): void;
  /** Opens the Clean Working Tree dialog for uncommitted changes. */
  cleanWorkingTree?: (source: HTMLElement) => void;
}

/** The message that stages, unstages, or discards one change. */
export function changeIndexMessage(
  repo: string,
  action: "stage" | "unstage" | "discard",
  change: GitWorkingTreeChange
) {
  const { path, oldPath } = change;
  // A rename is two paths to Git; acting on one would split the row in two.
  const both = change.status === "R" && oldPath !== undefined ? [oldPath, path] : [path];
  if (action === "stage") {
    // A staged rename's old path is gone from the index, so Git would refuse it.
    return { command: "stageFiles" as const, repo, files: change.staged ? [path] : both };
  }
  if (action === "unstage") {
    return { command: "unstageFiles" as const, repo, files: both };
  }
  return isUnstagedRename(change)
    ? { command: "discardFiles" as const, repo, files: [path], untracked: true, renamedFrom: oldPath }
    : { command: "discardFiles" as const, repo, files: [path], untracked: change.status === "U" };
}

function isUnstagedRename(change: GitWorkingTreeChange): boolean {
  return !change.staged && change.status === "R" && change.oldPath !== undefined;
}

/** Marks the card this component rendered, so its listener ignores any other card in the container. */
const CARD_MARK = "data-working-tree";

/**
 * The working tree's Changes card, with its behaviour: folding folders, the
 * tree/list switch, the stage, unstage, and discard buttons, and opening a
 * row. The graph tab and the VS Code sidebar both mount this one component,
 * so a change to the card reaches both.
 *
 * The container may show other content between renders (the graph tab shows a
 * commit's files there); the card's single listener acts only on its own card.
 */
export class ChangesCard {
  private changes: readonly GitWorkingTreeChange[] = [];
  private error: string | null = null;
  /** Folds survive a re-render, which every stage or discard causes. */
  private readonly closedFolders = new Set<string>();

  /**
   * @param container Where the card's clicks arrive; the card paints into it.
   * @param paint Puts the card's markup into the container; a host that keeps
   *   more state there, such as the scroll position, passes its own.
   */
  constructor(
    private readonly container: HTMLElement,
    private readonly host: ChangesCardHost,
    private layout: FileLayout = "tree",
    private readonly paint: (html: string) => void = (html) => {
      container.innerHTML = html;
    }
  ) {
    container.addEventListener("click", (event) => this.onClick(event));
  }

  /** Shows the given changes, in the given layout when the host passes one. */
  public render(changes: readonly GitWorkingTreeChange[], error: string | null, layout?: FileLayout) {
    this.changes = changes;
    this.error = error;
    if (layout !== undefined) {
      this.layout = layout;
    }
    this.paint(
      renderChangesCard(
        changes,
        error,
        this.closedFolders,
        this.layout,
        this.host.cleanWorkingTree !== undefined
      )
    );
    this.container.firstElementChild?.setAttribute(CARD_MARK, "");
  }

  private onClick(event: MouseEvent) {
    const target = event.target as Element;
    if (target.closest(`[${CARD_MARK}]`) === null) {
      return;
    }
    // The card handles its own clicks; a host listener further up must not
    // act on them too.
    event.stopPropagation();

    const cleanBtn = target.closest<HTMLElement>(".ncdCleanTreeBtn");
    if (cleanBtn !== null) {
      this.host.cleanWorkingTree?.(cleanBtn);
      return;
    }

    const layoutSwitch = target.closest<HTMLElement>(".ncdLayoutSwitch");
    if (layoutSwitch !== null) {
      this.layout = layoutSwitch.dataset.layout === "list" ? "list" : "tree";
      this.host.layoutChanged(this.layout);
      this.render(this.changes, this.error);
      return;
    }

    const folder = target.closest<HTMLElement>(".gitFolder");
    if (folder !== null) {
      this.toggleFolder(folder);
      return;
    }

    const row = target.closest<HTMLElement>(".changesFile");
    const change = row === null ? undefined : this.changeOf(row);
    if (change === undefined) {
      return;
    }
    const button = target.closest<HTMLElement>(".changesFileBtn");
    if (button === null) {
      this.host.open(change);
      return;
    }
    const action = button.dataset.action;
    if (action === "stage" || action === "unstage") {
      this.host.changeIndex(action, change);
      return;
    }
    // Discarding is the one action Git cannot undo, so it is confirmed first.
    const question = isUnstagedRename(change)
      ? l10n.changesDiscardRenameConfirm
      : change.status === "U"
        ? l10n.changesDiscardUntrackedConfirm
        : l10n.changesDiscardConfirm;
    showConfirmationDialog(
      question.replace(
        "{0}",
        `<b><i>${escapeHtml(change.path)}</i></b>`
      ),
      () => this.host.changeIndex("discard", change),
      null
    );
  }

  /** The change a row shows: a path can appear twice, staged and not. */
  private changeOf(row: HTMLElement): GitWorkingTreeChange | undefined {
    const staged = row.dataset.staged === "true";
    return this.changes.find((change) => change.path === row.dataset.path && change.staged === staged);
  }

  /** Folds a folder in place, animated, and remembers it for the next render. */
  private toggleFolder(folder: HTMLElement) {
    const item = folder.parentElement!;
    const open = item.classList.toggle("closed") === false;
    folder.querySelector(".gitFolderIcon")!.innerHTML = open ? svgIcons.openFolder : svgIcons.closedFolder;
    const contents = item.querySelector<HTMLElement>(":scope > .gitFolderContents");
    if (contents !== null) {
      foldElement(contents, open);
    }
    const path = decodeURIComponent(folder.dataset.folderpath ?? "");
    if (open) {
      this.closedFolders.delete(path);
    } else {
      this.closedFolders.add(path);
    }
  }
}
