/**
 * The main window's file row, shared so every file list in the app -- a
 * commit's files, a comparison, a review -- looks the same.
 */
import type { GitFileChange } from "@an-dr/commits-core-protocol/git";
import { renderLeafFolder } from "./fileTree";
import { resolveFileIcon } from "./utils/fileIcons";
import { escapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import { widgetSettings } from "./widgetSettings";
import { l10n } from "./strings";

/** What a caller adds to a row: classes, and markup before the status letter. */
export interface CommitFileRowExtra {
  className?: string;
  /** Set as `data-path` on the row, for a caller that finds rows by path. */
  dataPath?: string;
  trailingHtml?: string;
  /** Markup inside the file icon's slot, before the icon, such as a toggle drawn over it. */
  iconOverlayHtml?: string;
  /** Replaces the status letter; "" for a file shown unchanged. */
  status?: string;
}

/**
 * One row of a commit's file list. The shared tree owns the folders around it;
 * this owns only what the row itself says, which is the part the working tree's
 * changes panel renders differently while keeping the same tree.
 */
export function renderCommitFileRow(
  gitFile: GitFileChange,
  name: string,
  folder?: string,
  extra: CommitFileRowExtra = {}
): string {
  return (
    '<li class="gitFile ' +
    gitFile.type +
    (extra.className === undefined ? "" : " " + extra.className) +
    (gitFile.additions !== null && gitFile.deletions !== null ? " gitDiffPossible" : "") +
    '"' +
    (extra.dataPath === undefined ? "" : ' data-path="' + escapeHtml(extra.dataPath) + '"') +
    ' data-oldfilepath="' +
    encodeURIComponent(gitFile.oldFilePath) +
    '" data-newfilepath="' +
    encodeURIComponent(gitFile.newFilePath) +
    '" data-type="' +
    gitFile.type +
    '"' +
    (gitFile.additions === null || gitFile.deletions === null
      ? ' title="' + l10n.tooltipBinaryFile + '"'
      : "") +
    '><span class="gitFileIcon">' +
    (extra.iconOverlayHtml ?? "") +
    (resolveFileIcon(widgetSettings().fileIcons, name) ?? svgIcons.file) +
    '</span><span class="gitFileName">' +
    escapeHtml(name) +
    renderLeafFolder(folder) +
    "</span>" +
    renderGitFileAddDel(gitFile) +
    (extra.trailingHtml ?? "") +
    // The status letter sits last, where the working-tree rows show theirs.
    '<span class="gitFileStatus"' +
    (gitFile.type === "R"
      ? ' title="' +
        escapeHtml(
          l10n.tooltipRenamedTo
            .replace("{0}", gitFile.oldFilePath)
            .replace("{1}", gitFile.newFilePath)
        ) +
        '"'
      : "") +
    ">" +
    (extra.status ?? gitFile.type) +
    "</span>" +
    "</li>"
  );
}
/**
 * The change count beside a file's name: a binary file (additions/deletions
 * null) or one that is not counted yet shows nothing, an added or deleted file shows only the side that
 * applies to it, and anything else shows both.
 */
export function renderGitFileAddDel(gitFile: GitFileChange): string {
  if (typeof gitFile.additions !== "number" || typeof gitFile.deletions !== "number") {
    return "";
  }
  const additionsTitle = (gitFile.additions !== 1
    ? l10n.tooltipAdditions
    : l10n.tooltipAddition
  ).replace("{0}", String(gitFile.additions));
  const deletionsTitle = (gitFile.deletions !== 1
    ? l10n.tooltipDeletions
    : l10n.tooltipDeletion
  ).replace("{0}", String(gitFile.deletions));
  const additionsHtml =
    '<span class="gitFileAdditions" title="' + additionsTitle + '">+' + gitFile.additions + "</span>";
  const deletionsHtml =
    '<span class="gitFileDeletions" title="' + deletionsTitle + '">&minus;' + gitFile.deletions + "</span>";
  if (gitFile.type === "A") {
    return '<span class="gitFileAddDel">' + additionsHtml + "</span>";
  }
  if (gitFile.type === "D") {
    return '<span class="gitFileAddDel">' + deletionsHtml + "</span>";
  }
  return '<span class="gitFileAddDel">' + additionsHtml + deletionsHtml + "</span>";
}
