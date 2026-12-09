import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { buildFileTree, renderFileTree } from "./fileTree";
import { resolveFileIcon } from "./utils/fileIcons";
import { escapeHtml } from "./utils/html";
import { svgIcons, toolbarIcons } from "./utils/icons";

/**
 * One changed file, rendered as a leaf of the same tree a commit's file list
 * uses. The folder above it says where it lives, so the row carries only what
 * is specific to the working tree: which side of the index it is on, its
 * status, its counts, and the actions that move it.
 */
function renderRow(change: GitWorkingTreeChange, name: string): string {
  const renamedFrom =
    change.oldPath === undefined ? "" : ` ${ARROW} ${escapeHtml(change.oldPath)}`;
  return (
    `<li class="changesFile ${change.staged ? "staged" : "unstaged"}"` +
    ` data-path="${escapeHtml(change.path)}"` +
    ` data-staged="${change.staged}" data-status="${change.status}"` +
    ` title="${escapeHtml(change.path)}${renamedFrom}">` +
    `<span class="changesFileIcon">${resolveFileIcon(viewState.fileIcons, name) ?? svgIcons.file}</span>` +
    `<span class="changesFileName ${change.status}">${escapeHtml(name)}</span>` +
    `<span class="changesFileStaged" title="${escapeHtml(
      change.staged ? l10n.changesStagedSection : l10n.changesUnstagedSection
    )}"></span>` +
    renderCounts(change) +
    `<span class="changesFileStatus" title="${statusTitle(change.status)}">${change.status}</span>` +
    renderActions(change) +
    `</li>`
  );
}

/**
 * The actions each side offers: a staged file can only be taken back out, while
 * an unstaged one can be staged or thrown away.
 */
function renderActions(change: GitWorkingTreeChange): string {
  const button = (action: string, title: string, icon: string) =>
    `<button class="changesFileBtn" data-action="${action}" title="${escapeHtml(title)}"` +
    ` aria-label="${escapeHtml(title)}">${icon}</button>`;
  return (
    `<span class="changesFileActions">` +
    (change.staged
      ? button("unstage", l10n.changesUnstageFile, toolbarIcons.minus)
      : button("stage", l10n.changesStageFile, toolbarIcons.plus) +
        button("discard", l10n.changesDiscardFile, toolbarIcons.cross)) +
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
    `<span class="changesFileDel">-${change.deletions}</span></span>`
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
 * The commit surface: a title line, a body, an amend toggle, and the button.
 * The button waits for a title, because Git rejects an empty message; an empty
 * tree is left for Git to refuse, since it says why.
 */
export function renderChangesFooter(draft: CommitDraft, amend: boolean): string {
  return (
    `<div class="changesFooter">` +
    `<input id="changesTitle" type="text" spellcheck="true" autocomplete="off"` +
    ` placeholder="${escapeHtml(l10n.changesTitlePlaceholder)}" value="${escapeHtml(draft.title)}">` +
    `<textarea id="changesBody" rows="3" spellcheck="true"` +
    ` placeholder="${escapeHtml(l10n.changesBodyPlaceholder)}">${escapeHtml(draft.body)}</textarea>` +
    `<div class="changesFooterRow">` +
    `<label class="changesAmend"><input id="changesAmend" type="checkbox"` +
    `${amend ? " checked" : ""}> ${escapeHtml(l10n.changesAmend)}</label>` +
    `<button id="changesCommitBtn" class="roundedBtn"${draft.title.trim() === "" ? " disabled" : ""}>` +
    `${escapeHtml(l10n.changesCommit)}</button>` +
    `</div></div>`
  );
}

/**
 * Wires a rendered footer to its owner's draft. Typing keeps the draft and the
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
 * Builds the working-tree body as one folder tree covering every change, staged
 * and unstaged alike, each row saying which side of the index it is on. It is
 * the same tree a commit's file list renders, so a path sits in the same place
 * whichever of the two the user is looking at.
 */
export function renderChangesPanel(
  changes: readonly GitWorkingTreeChange[],
  error: string | null,
  closedFolders: ReadonlySet<string> = new Set()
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
  const tree = buildFileTree(changes.map((change) => `${change.path}\u0000${change.staged}`));
  applyClosedFolders(tree, closedFolders);
  return renderFileTree(tree, (index) => renderRow(changes[index], baseName(changes[index].path)));
}
