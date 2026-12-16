import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { buildFileTree, type FileLayout, renderFileList, renderFileTree, renderLeafFolder } from "./fileTree";
import { resolveFileIcon } from "./utils/fileIcons";
import { escapeHtml } from "./utils/html";
import { svgIcons, toolbarIcons } from "./utils/icons";
import { widgetSettings } from "./widgetSettings";
import type { GitFolder } from "./webviewTypes";
import { l10n } from "./strings";

/**
 * One changed file, rendered as a leaf of the same tree a commit's file list
 * uses. The folder above it says where it lives, so the row carries only what
 * is specific to the working tree: which side of the index it is on, its
 * status, its counts, and the actions that move it.
 */
function renderRow(change: GitWorkingTreeChange, name: string, folder?: string): string {
  const renamedFrom =
    change.oldPath === undefined ? "" : ` ${ARROW} ${escapeHtml(change.oldPath)}`;
  return (
    `<li class="changesFile ${change.staged ? "staged" : "unstaged"}${change.editedSinceStaged ? " edited" : ""}"` +
    ` data-path="${escapeHtml(change.path)}"` +
    ` data-staged="${change.staged}" data-status="${change.status}"` +
    ` title="${escapeHtml(change.path)}${renamedFrom}">` +
    `<span class="changesFileIcon">${resolveFileIcon(widgetSettings().fileIcons, name) ?? svgIcons.file}</span>` +
    `<span class="changesFileName ${change.status}">${escapeHtml(name)}${renderLeafFolder(folder)}</span>` +
    `<span class="changesFileStaged" title="${escapeHtml(
      change.editedSinceStaged
        ? l10n.changesEditedSinceStaged
        : change.staged
          ? l10n.changesStagedSection
          : l10n.changesUnstagedSection
    )}"></span>` +
    renderCounts(change) +
    `<span class="changesFileStatus" title="${statusTitle(change.status)}">${change.status}</span>` +
    renderActions(change) +
    `</li>`
  );
}

/**
 * The actions each side offers: a staged file can only be taken back out, while
 * an unstaged one can be staged or thrown away. A staged rename edited since has
 * both sides, so it offers all three; staging and discarding act on the edits.
 */
function renderActions(change: GitWorkingTreeChange): string {
  const button = (action: string, title: string, icon: string) =>
    `<button class="changesFileBtn" data-action="${action}" title="${escapeHtml(title)}"` +
    ` aria-label="${escapeHtml(title)}">${icon}</button>`;
  return (
    `<span class="changesFileActions">` +
    (change.staged ? button("unstage", l10n.changesUnstageFile, toolbarIcons.minus) : "") +
    (!change.staged || change.editedSinceStaged
      ? button("stage", l10n.changesStageFile, toolbarIcons.plus) +
        button("discard", l10n.changesDiscardFile, toolbarIcons.cross)
      : "") +
    `</span>`
  );
}

const ARROW = "&#8592;";

function renderCounts(change: GitWorkingTreeChange): string {
  if (change.additions === null || change.deletions === null) {
    return "";
  }
  return (
    `<span class="changesFileCounts">` +
    `<span class="changesFileAdd">+${change.additions}</span>` +
    `<span class="changesFileDel">&minus;${change.deletions}</span></span>`
  );
}

function statusTitle(status: GitWorkingTreeChange["status"]): string {
  switch (status) {
    case "A":
      return l10n.changesStatusAdded;
    case "D":
      return l10n.changesStatusDeleted;
    case "R":
      return l10n.changesStatusRenamed;
    case "U":
      return l10n.changesStatusUntracked;
    case "C":
      return l10n.changesStatusConflicted;
    default:
      return l10n.changesStatusModified;
  }
}

/** The file's own name, taken from the change rather than the tree's key. */
function baseName(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? path : path.slice(slash + 1);
}

/**
 * Applies remembered folds to a freshly built tree. Staging a file re-reads the
 * whole working tree, so without this every fold would spring open under the
 * user on each action.
 */
function applyClosedFolders(folder: GitFolder, closed: ReadonlySet<string>): void {
  for (const entry of Object.values(folder.contents)) {
    if (entry.type === "folder") {
      entry.open = !closed.has(entry.folderPath);
      applyClosedFolders(entry, closed);
    }
  }
}

/** A commit message as the form edits it: a one-line title and a free body. */
export interface CommitDraft {
  title: string;
  body: string;
}

/**
 * The message Git records for a draft: the title, then a blank line and the
 * body when there is one. Surrounding blank lines are dropped, as Git would.
 */
export function joinCommitMessage(draft: CommitDraft): string {
  const title = draft.title.trim();
  const body = draft.body.replace(/^\s*\n/, "").trimEnd();
  return body === "" ? title : `${title}\n\n${body}`;
}

/** Splits a recorded message into the form's title and body, the inverse of joinCommitMessage. */
export function splitCommitMessage(message: string): CommitDraft {
  const lines = message.replace(/\r\n?/g, "\n").split("\n");
  const title = (lines.shift() ?? "").trim();
  return { title, body: lines.join("\n").replace(/^\n+/, "").trimEnd() };
}


/**
 * Wires the commit form in the details area to its owner's draft. Typing keeps the draft and the
 * button in step; Ctrl+Enter commits; ticking amend asks for the last commit's
 * message, which `fillDraft` later puts into the fields while they are empty.
 */
export function wireChangesFooter(handlers: {
  draft: CommitDraft;
  onChange: (draft: CommitDraft, amend: boolean) => void;
  onCommit: () => void;
  onAmendChecked: () => void;
}): { fillDraft: (draft: CommitDraft) => void } {
  const title = document.getElementById("changesTitle") as HTMLInputElement | null;
  const body = document.getElementById("changesBody") as HTMLTextAreaElement | null;
  const amend = document.getElementById("changesAmend") as HTMLInputElement | null;
  const button = document.getElementById("changesCommitBtn") as HTMLButtonElement | null;
  if (title === null || body === null || amend === null || button === null) {
    return { fillDraft: () => {} };
  }
  const update = () => {
    handlers.draft.title = title.value;
    handlers.draft.body = body.value;
    button.disabled = title.value.trim() === "";
    handlers.onChange(handlers.draft, amend.checked);
  };
  const commitOnCtrlEnter = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!button.disabled) {
        handlers.onCommit();
      }
    } else if (e.key === "Enter" && e.target === title) {
      // A title is one line; Enter moves on to the body instead.
      e.preventDefault();
      body.focus();
    }
  };
  title.addEventListener("input", update);
  body.addEventListener("input", update);
  title.addEventListener("keydown", commitOnCtrlEnter);
  body.addEventListener("keydown", commitOnCtrlEnter);
  amend.addEventListener("change", () => {
    update();
    if (amend.checked) {
      handlers.onAmendChecked();
    }
  });
  button.addEventListener("click", () => {
    if (!button.disabled) {
      handlers.onCommit();
    }
  });
  return {
    fillDraft: (draft) => {
      // Only into empty fields: what the user has typed is never replaced.
      if (title.value.trim() !== "" || body.value.trim() !== "" || !amend.checked) {
        return;
      }
      title.value = draft.title;
      body.value = draft.body;
      update();
    }
  };
}

/**
 * The file card both states of the files panel share: a header naming the list,
 * its file count and its line totals, over the scrollable list itself. The
 * working tree calls it Changes and a revision calls it Files, so selecting a
 * commit changes what the card holds, not how it looks.
 */
export function renderFilesCard(
  label: string,
  count: number,
  totals: { additions: number; deletions: number } | null,
  listHtml: string,
  layout?: FileLayout,
  extraActionsHtml: string = ""
): string {
  return (
    `<div class="ncdChangesCard">` +
    `<div class="ncdChangesHead"><span>${escapeHtml(label)}</span>` +
    (count === 0 ? "" : `<span class="ncdChangesCount">${count}</span>`) +
    (totals === null || count === 0
      ? ""
      : renderFilesTotals(totals)) +
    extraActionsHtml +
    (layout === undefined ? "" : renderLayoutSwitch(layout)) +
    `</div>` +
    `<div class="ncdChangesList">${listHtml}</div>` +
    `</div>`
  );
}

/** The line totals in the header of the file card. */
export function renderFilesTotals(totals: { additions: number; deletions: number }): string {
  return (
    `<span class="ncdChangesTotals"><span class="changesFileAdd">+${totals.additions}</span>` +
    `<span class="changesFileDel">&minus;${totals.deletions}</span></span>`
  );
}

function renderCleanWorkingTreeAction(): string {
  const title = l10n.cleanWorkingTree;
  return (
    `<button class="ncdCleanTreeBtn" title="${escapeHtml(title)}"` +
    ` aria-label="${escapeHtml(title)}">` +
    toolbarIcons.cleanWorkingTree +
    `</button>`
  );
}

/**
 * The header's switch between a tree and a flat list. It shows the layout a
 * click would switch to, as a toolbar toggle does, and says so in its title.
 */
function renderLayoutSwitch(layout: FileLayout): string {
  const next = layout === "tree" ? "list" : "tree";
  const title = next === "list" ? l10n.filesViewAsList : l10n.filesViewAsTree;
  return (
    `<button class="ncdLayoutSwitch" data-layout="${next}" title="${escapeHtml(title)}"` +
    ` aria-label="${escapeHtml(title)}">` +
    (next === "list" ? toolbarIcons.listView : toolbarIcons.treeView) +
    `</button>`
  );
}

/**
 * The working-tree change list in the shared file card. A layout adds the
 * tree/list switch to the header; a host that passes none gets a tree and no
 * switch.
 */
export function renderChangesCard(
  changes: readonly GitWorkingTreeChange[],
  error: string | null,
  closedFolders: ReadonlySet<string> = new Set(),
  layout?: FileLayout,
  showCleanAction: boolean = false
): string {
  const count = new Set(changes.map((change) => change.path)).size;
  const totals = { additions: 0, deletions: 0 };
  for (const change of changes) {
    totals.additions += change.additions ?? 0;
    totals.deletions += change.deletions ?? 0;
  }
  return renderFilesCard(
    l10n.ncdFilesHeading,
    count,
    error === null ? totals : null,
    renderChangesPanel(changes, error, closedFolders, layout ?? "tree"),
    layout,
    showCleanAction ? renderCleanWorkingTreeAction() : ""
  );
}

/**
 * Builds the working-tree body as one folder tree covering every change, staged
 * and unstaged alike, each row saying which side of the index it is on. It is
 * the same tree a commit's file list renders, so a path sits in the same place
 * whichever of the two the user is looking at.
 */
export function renderChangesPanel(
  changes: readonly GitWorkingTreeChange[],
  error: string | null,
  closedFolders: ReadonlySet<string> = new Set(),
  layout: FileLayout = "tree"
): string {
  if (error !== null) {
    return `<div class="changesMessage">${escapeHtml(error)}</div>`;
  }
  if (changes.length === 0) {
    return `<div class="changesMessage">${escapeHtml(l10n.changesNothingToCommit)}</div>`;
  }
  // A file that is staged and then edited again is two changes sharing one
  // path: Git reports the index side and the worktree side separately, and both
  // are actionable. The tree keys leaves by name, so the side is folded into the
  // key to keep them apart; the row takes its name from the change instead.
  if (layout === "list") {
    return renderFileList(
      changes.map((change) => change.path),
      (index, name, folder) => renderRow(changes[index], name, folder)
    );
  }
  const tree = buildFileTree(changes.map((change) => `${change.path}\u0000${change.staged}`));
  applyClosedFolders(tree, closedFolders);
  return renderFileTree(tree, (index) => renderRow(changes[index], baseName(changes[index].path)));
}
