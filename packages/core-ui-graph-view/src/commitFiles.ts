import type { GitFileChange, GitFileChangeType } from "@an-dr/commits-core-protocol/git";
import { renderFilesCard, renderFilesTotals } from "@an-dr/commits-core-ui-widgets/changesPanelRender";
import { sumChanges } from "@an-dr/commits-core-ui-widgets/commitDetailsDock";
import { renderCommitFileRow, renderGitFileAddDel } from "@an-dr/commits-core-ui-widgets/commitFileRow";
import { buildFileTree, type FileLayout, renderFileList, renderFileTree } from "@an-dr/commits-core-ui-widgets/fileTree";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";
import { addListenerToClass } from "@an-dr/commits-core-ui-widgets/utils/dom";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { svgIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";
import { foldElement } from "@an-dr/commits-core-ui-widgets/utils/motion";
import type { GitFolder } from "@an-dr/commits-core-ui-widgets/webviewTypes";

import { diffTool } from "./externalTools";

/**
 * The changed-file list of one revision or a two-revision comparison, as the
 * side panel shows it: its card, folder folding, a click to the docked diff,
 * and a double click to the configured diff tool or the host's diff view.
 */

/** What the file list reads from and asks of the view that shows it. */
export interface CommitFilesContext {
  repo(): string | null;
  /** Opens the docked diff panel on a file, before its content arrives. */
  openDiff(filePath: string): void;
  /** Persists the page state, which records which folders are open. */
  saveState(): void;
}

/**
 * Wires the changed-file list in the side panel. The revisions are passed in
 * because the same list serves one commit and a two-commit comparison.
 */
export function registerCommitFileListeners(
  fileTree: GitFolder,
  fromHash: string,
  toHash: string,
  context: CommitFilesContext
) {
  addListenerToClass("gitFolder", "click", (e) => {
    const sourceElem = <HTMLElement>(<Element>e.target!).closest(".gitFolder");
    const parent = sourceElem.parentElement!;
    parent.classList.toggle("closed");
    const isOpen = !parent.classList.contains("closed");
    parent.children[0].children[0].innerHTML = isOpen
      ? svgIcons.openFolder
      : svgIcons.closedFolder;
    foldElement(<HTMLElement>parent.children[1], isOpen);
    alterGitFileTree(fileTree, decodeURIComponent(sourceElem.dataset.folderpath!), isOpen);
    context.saveState();
  });
  // A single click shows the file in the docked panel; a double click hands
  // it to the editor's own diff view, which is the only way to edit it.
  addListenerToClass("gitFile", "click", (e) => {
    const file = readClickedFile(e);
    if (file === null) {
      return;
    }
    context.openDiff(file.newFilePath);
    sendMessage({
      command: "fullDiffContent",
      repo: context.repo()!,
      fromHash,
      toHash,
      oldFilePath: file.oldFilePath,
      newFilePath: file.newFilePath,
      type: file.type
    });
  });
  addListenerToClass("gitFile", "dblclick", (e) => {
    const file = readClickedFile(e);
    if (file === null) {
      return;
    }
    // A configured diff tool takes the double click over, because that is
    // what configuring one means; with none the host's own diff view still
    // answers it, as it always has.
    const tool = diffTool(viewState.tools);
    if (tool !== null) {
      sendMessage({
        command: "runTool",
        repo: context.repo()!,
        program: tool.command,
        args: [...tool.diffArgs],
        diff: {
          oldFilePath: file.oldFilePath,
          newFilePath: file.newFilePath,
          fromHash,
          toHash,
          type: file.type
        }
      });
      return;
    }
    sendMessage({
      command: "viewDiff",
      repo: context.repo()!,
      commitHash: toHash,
      oldFilePath: file.oldFilePath,
      newFilePath: file.newFilePath,
      type: file.type
    });
  });
}

/** The change a click landed on, or null when the row has no viewable diff. */
function readClickedFile(e: Event) {
  const sourceElem = <HTMLElement>(<Element>e.target).closest(".gitFile")!;
  if (!sourceElem.classList.contains("gitDiffPossible")) {
    return null;
  }
  return {
    oldFilePath: decodeURIComponent(sourceElem.dataset.oldfilepath!),
    newFilePath: decodeURIComponent(sourceElem.dataset.newfilepath!),
    type: <GitFileChangeType>sourceElem.dataset.type
  };
}

export function generateGitFileTree(gitFiles: GitFileChange[]) {
  return buildFileTree(gitFiles.map((gitFile) => gitFile.newFilePath));
}

function generateGitFileTreeHtml(folder: GitFolder, gitFiles: GitFileChange[]) {
  return renderFileTree(folder, (index, name) => renderCommitFileRow(gitFiles[index], name));
}

/** A revision's or a comparison's files, in the card the working tree's changes use. */
export function renderCommitFilesCard(folder: GitFolder, gitFiles: GitFileChange[], layout: FileLayout) {
  return renderFilesCard(
    l10n.ncdFilesHeading,
    gitFiles.length,
    sumChanges(gitFiles),
    layout === "list"
      ? renderFileList(
          gitFiles.map((file) => file.newFilePath),
          (index, name, parent) => renderCommitFileRow(gitFiles[index], name, parent)
        )
      : generateGitFileTreeHtml(folder, gitFiles),
    layout
  );
}

/**
 * Adds the changed lines to the file card on screen. The rows stay as they are,
 * so that neither the scroll position nor a click on its way is lost.
 */
export function showChangedLines(panel: HTMLElement, files: readonly GitFileChange[]) {
  const byPath = new Map(files.map((file) => [file.newFilePath, file]));
  for (const row of Array.from(panel.querySelectorAll<HTMLElement>(".gitFile"))) {
    const file = byPath.get(decodeURIComponent(row.dataset.newfilepath!));
    if (file === undefined) {
      continue;
    }
    if (file.additions === null || file.deletions === null) {
      row.classList.remove("gitDiffPossible");
      row.title = l10n.tooltipBinaryFile;
      continue;
    }
    row.querySelector(".gitFileName")!.insertAdjacentHTML("afterend", renderGitFileAddDel(file));
    row.querySelector(".gitFileAddDel")?.classList.add("appearing");
  }
  const totals = sumChanges(files);
  const count = panel.querySelector(".ncdChangesCount");
  if (totals !== null && count !== null) {
    count.insertAdjacentHTML("afterend", renderFilesTotals(totals));
    count.nextElementSibling!.classList.add("appearing");
  }
}

function alterGitFileTree(folder: GitFolder, folderPath: string, open: boolean) {
  let path = folderPath.split("/"),
    i,
    cur = folder;
  for (i = 0; i < path.length; i++) {
    if (typeof cur.contents[path[i]] !== "undefined") {
      cur = <GitFolder>cur.contents[path[i]];
      if (i === path.length - 1) {
        cur.open = open;
        return;
      }
    } else {
      return;
    }
  }
}
