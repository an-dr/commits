import type {
  GitCommitDetails,
  GitCommitNode,
  GitFileChange
} from "@an-dr/commits-core-protocol/git";
import type { CommitDraft } from "./changesPanelRender";
import {
  getCommittedAuthorInitials,
  getCommittedInitialsBackgroundColor
} from "./utils/committedColumn";
import { escapeHtml } from "./utils/html";
import { renderMarkdown } from "./utils/markdown";
import { renderTagPill } from "./utils/refPills";
import { l10n } from "./strings";

/*
 * The details area at the bottom of the files panel, which follows the
 * selection. Every state puts the same things in the same
 * places -- who and which on the first row, the title under it, the body or a
 * summary next, the actions last -- so the eye finds them wherever it looks.
 *
 * These are pure renderers: the view decides which state applies and wires the
 * buttons, through the data-ncd-action attributes rendered here.
 */

/** Length past which a commit title is long, and past which it is too long. */
export const TITLE_SOFT_LIMIT = 50;
export const TITLE_HARD_LIMIT = 72;

const SHORT_HASH = 7;

/**
 * Lines added and removed across a set of file changes, binary files aside;
 * `null` while they are not counted.
 */
export function sumChanges(
  changes: readonly GitFileChange[]
): { additions: number; deletions: number } | null {
  let additions = 0;
  let deletions = 0;
  for (const change of changes) {
    if (change.additions === undefined || change.deletions === undefined) return null;
    additions += change.additions ?? 0;
    deletions += change.deletions ?? 0;
  }
  return { additions, deletions };
}

/** "3 days ago" in the display locale, from a Git timestamp in seconds. */
export function formatRelativeDate(seconds: number, locale: string, now: number = Date.now()): string {
  const diff = seconds - now / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60]
  ];
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  for (const [unit, size] of units) {
    if (Math.abs(diff) >= size) {
      return format.format(Math.round(diff / size), unit);
    }
  }
  return format.format(0, "minute");
}

function absoluteDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString();
}

function fill(template: string, ...values: (string | number)[]): string {
  return values.reduce<string>((text, value, i) => text.replace(`{${i}}`, String(value)), template);
}

/** An author's avatar: the fetched image when there is one, otherwise initials. */
export function renderDockAvatar(author: string, email: string, image: string | null, extraClass = ""): string {
  const cls = `ncdAvatar${extraClass === "" ? "" : " " + extraClass}`;
  const tip = email === "" ? author : `${author} <${email}>`;
  if (image !== null) {
    return `<img class="${cls}" src="${escapeHtml(image)}" alt="" title="${escapeHtml(tip)}">`;
  }
  const background = getCommittedInitialsBackgroundColor(email !== "" ? email : author);
  return (
    `<span class="${cls}" style="background-color:${background}" title="${escapeHtml(tip)}">` +
    `${escapeHtml(getCommittedAuthorInitials(author, email))}</span>`
  );
}

function hashChip(hash: string, action: string, title: string): string {
  return (
    `<button class="ncdHash" data-ncd-action="${action}" data-hash="${escapeHtml(hash)}"` +
    ` title="${escapeHtml(title)}">${escapeHtml(hash.slice(0, SHORT_HASH))}</button>`
  );
}

function iconButton(action: string, title: string, glyph: string): string {
  return (
    `<button class="ncdIconBtn" data-ncd-action="${action}" title="${escapeHtml(title)}"` +
    ` aria-label="${escapeHtml(title)}">${glyph}</button>`
  );
}

function textButton(action: string, label: string, title = label, disabled = false): string {
  return (
    `<button class="ncdBtn" data-ncd-action="${action}" title="${escapeHtml(title)}"` +
    `${disabled ? " disabled" : ""}>${escapeHtml(label)}</button>`
  );
}

/** The lines a set of changes adds and removes, after a separator; nothing while not counted. */
export function renderChangedLines(changes: readonly GitFileChange[]): string {
  const sum = sumChanges(changes);
  if (sum === null) return "";
  const { additions, deletions } = sum;
  return (
    ` &middot; <span class="ncdAdd">+${additions}</span> <span class="ncdDel">&minus;${deletions}</span>`
  );
}

/**
 * Ref labels in the graph's own shapes -- a rectangle for a branch, a pennant
 * for a tag -- but grey, since the area has no lane colour to give them.
 */
function refPills(refs: GitCommitNode["refs"]): string {
  if (refs.length === 0) {
    return "";
  }
  return (
    `<div class="ncdRefs">` +
    refs
      .map((ref) =>
        ref.type === "tag"
          ? renderTagPill(ref.name)
          : `<span class="gitRef ${ref.type}" title="${escapeHtml(ref.name)}">` +
            `<span class="gitRefName">${escapeHtml(ref.name)}</span></span>`
      )
      .join("") +
    `</div>`
  );
}

function split(message: string): { title: string; body: string } {
  const lines = message.replace(/\r\n?/g, "\n").split("\n");
  const title = (lines.shift() ?? "").trim();
  return { title, body: lines.join("\n").replace(/^\n+/, "").trimEnd() };
}

/** What the area knows about one commit, from the table row and its details reply. */
export interface DockCommit {
  details: GitCommitDetails;
  /** The table row, for its refs; absent when the commit is not loaded. */
  node: GitCommitNode | undefined;
  avatar: string | null;
  locale: string;
}

/**
 * One commit: author and hash, title, refs, the body, and its change counts.
 * A collapsed body leaves the title and the counts, to give the files room.
 */
export function renderCommitDock(commit: DockCommit, bodyCollapsed = false): string {
  const { details } = commit;
  const message = split(details.body);
  const committer =
    details.committer !== "" && details.committer !== details.author
      ? " &middot; " + escapeHtml(fill(l10n.ncdCommittedBy, details.committer))
      : "";
  const parents = details.parents
    .map((parent) => hashChip(parent, "goto", l10n.ncdGoToCommit))
    .join(" ");
  const hasBody = message.body !== "";
  const relative = formatRelativeDate(details.date, commit.locale);
  const absDate = absoluteDate(details.date);
  return (
    `<div class="ncdDock ncdCommitDock${hasBody && bodyCollapsed ? " bodyCollapsed" : ""}">` +
    `<div class="ncdMeta">` +
    renderDockAvatar(details.author, details.email, commit.avatar) +
    `<div class="ncdWho"><b>${escapeHtml(details.author)}</b>` +
    `<span title="${escapeHtml(absDate)}">` +
    `${escapeHtml(relative)}${committer}</span></div>` +
    `<div class="ncdMetaEnd"><div class="ncdRow">` +
    hashChip(details.hash, "copyHash", l10n.ncdCopyHash) +
    iconButton("openModal", l10n.ncdAllDetails, "&#x2922;") +
    `</div><span class="ncdHashDate" title="${escapeHtml(absDate)}">${escapeHtml(relative)}</span></div></div>` +
    `<div class="ncdTitleLine"><div class="ncdTitle">${escapeHtml(message.title)}</div>` +
    (hasBody
      ? iconButton(
          "toggleBody",
          bodyCollapsed ? l10n.ncdShowBody : l10n.ncdHideBody,
          `<span class="ncdChevron">&#x25BE;</span>`
        )
      : "") +
    `</div>` +
    refPills(commit.node?.refs ?? []) +
    (hasBody ? `<div class="ncdBody ncdMarkdown">${renderMarkdown(message.body)}</div>` : "") +
    // The file count and line totals head the file card above, so the bar
    // under the message carries only where the commit came from.
    (parents === ""
      ? ""
      : `<div class="ncdFoot"><span class="ncdParents">${escapeHtml(l10n.ncdParent)} ${parents}</span></div>`) +
    `</div>`
  );
}

/** Who a commit made here would be recorded as. */
export interface DockAuthor {
  name: string;
  email: string;
  /** Where the identity comes from: a config level, or "commit" for a one-off override. */
  source: string | null;
}

/** What the area needs to describe the working tree it would commit. */
export interface DockWorkingTree {
  draft: CommitDraft;
  amend: boolean;
  /** The branch HEAD is on, or null when it is detached. */
  branch: string | null;
  /** The commit amend would replace, or null in a repository with none. */
  head: string | null;
  staged: number;
  unstaged: number;
  /** Null until the identity has been read. */
  author: DockAuthor | null;
  /** Whether the description shows its rendered Markdown instead of the editor. */
  preview: boolean;
}

function authorSource(author: DockAuthor): string {
  switch (author.source) {
    case "commit":
      return l10n.ncdAuthorThisCommit;
    case "local":
      return l10n.ncdAuthorLocal;
    case "global":
      return l10n.ncdAuthorGlobal;
    case null:
      return "";
    default:
      return author.source;
  }
}

/**
 * The commit form in the same places as a commit: who it will be recorded as
 * on the first row, then one card holding the title and the description, then
 * amend and the button. The fields keep the ids of the classic form, so the
 * same wiring drives both.
 */
export function renderWorkingTreeDock(tree: DockWorkingTree): string {
  const title = tree.draft.title;
  const target = tree.branch === null ? "HEAD" : tree.branch;
  const amendHash =
    tree.head === null ? "" : ` <span class="ncdHash static">${escapeHtml(tree.head.slice(0, SHORT_HASH))}</span>`;
  const author = tree.author;
  const source = author !== null ? authorSource(author) : "";
  const who =
    author !== null && author.name !== ""
      ? renderDockAvatar(author.name, author.email, null) +
        `<div class="ncdWho" title="${escapeHtml(
          `${author.name} <${author.email}>${source === "" ? "" : ` · ${source}`}`
        )}"><b>${escapeHtml(author.name)}</b><span>` +
        escapeHtml(author.email) +
        (source === "" ? "" : `<span class="ncdAuthorScope"> &middot; ${escapeHtml(source)}</span>`) +
        `</span></div>`
      : `<span class="ncdAvatar wip">?</span>` +
        `<div class="ncdWho"><b>${escapeHtml(author === null ? l10n.loading : l10n.ncdAuthorUnset)}</b>` +
        `<span>${escapeHtml(fill(l10n.ncdStagedUnstaged, tree.staged, tree.unstaged))}</span></div>`;
  return (
    // The author line opens the composer card, as it opens a commit's details
    // card, so the two states share one frame.
    `<div class="ncdDock changesFooter">` +
    `<div class="ncdComposer${tree.preview ? " preview" : ""}">` +
    `<div class="ncdMeta">` +
    who +
    `<div class="ncdRow">` +
    `<span class="ncdHash static ncdTargetChip" title="${escapeHtml(`${l10n.ncdCommitTarget}: ${target}`)}">&rarr; ${escapeHtml(target)}</span>` +
    iconButton("editAuthor", l10n.ncdEditAuthor, "&#x270E;") +
    `</div></div>` +
    `<div class="ncdComposerTitle">` +
    `<input id="changesTitle" type="text" spellcheck="true" autocomplete="off"` +
    ` placeholder="${escapeHtml(l10n.changesTitlePlaceholder)}" value="${escapeHtml(title)}">` +
    `<span class="ncdCounter${titleCounterClass(title)}" id="ncdTitleCounter" title="${escapeHtml(
      l10n.ncdTitleLimit
    )}">${title.trim().length}/${TITLE_HARD_LIMIT}</span></div>` +
    `<textarea id="changesBody" rows="3" spellcheck="true"` +
    ` placeholder="${escapeHtml(l10n.changesBodyPlaceholder)}">${escapeHtml(tree.draft.body)}</textarea>` +
    `<div class="ncdPreview ncdMarkdown" id="ncdBodyPreview">${
      tree.preview ? renderMarkdown(tree.draft.body) : ""
    }</div>` +
    `<div class="ncdComposerBar">` +
    `<span class="ncdTabs">` +
    `<button class="ncdTab${tree.preview ? "" : " on"}" data-ncd-action="writeBody">${escapeHtml(l10n.ncdWrite)}</button>` +
    `<button class="ncdTab${tree.preview ? " on" : ""}" data-ncd-action="previewBody">${escapeHtml(
      l10n.ncdPreview
    )}</button></span>` +
    `<span class="ncdMuted ncdMarkdownHint">${escapeHtml(l10n.ncdMarkdownHint)}</span>` +
    `</div></div>` +
    `<div class="ncdFoot">` +
    `<label class="changesAmend"><input id="changesAmend" type="checkbox"${tree.amend ? " checked" : ""}${
      tree.head === null ? " disabled" : ""
    }> ${escapeHtml(l10n.ncdAmend)}${amendHash}</label>` +
    `<button id="changesCommitBtn" class="roundedBtn" title="Ctrl+Enter"${title.trim() === "" ? " disabled" : ""}>` +
    `${escapeHtml(tree.amend ? l10n.ncdAmendButton : fill(l10n.ncdCommitFiles, tree.staged))}</button>` +
    `</div></div>`
  );
}

/** The identity the author window starts from. */
export interface AuthorForm {
  name: string;
  email: string;
  /** Where saving writes it: this repository, every repository, or this commit only. */
  scope: "local" | "global" | "commit";
}

/** The window that shows and changes who commits are recorded as. */
export function renderAuthorModal(form: AuthorForm): string {
  const option = (value: AuthorForm["scope"], label: string, hint: string) =>
    `<label class="ncdScope"><input type="radio" name="ncdAuthorScope" value="${value}"${
      form.scope === value ? " checked" : ""
    }><span><b>${escapeHtml(label)}</b><span class="ncdMuted">${escapeHtml(hint)}</span></span></label>`;
  return (
    `<div class="ncdModal ncdAuthorModal" role="dialog" aria-modal="true" aria-labelledby="ncdModalTitle">` +
    `<div class="ncdModalHead"><span id="ncdModalTitle">${escapeHtml(l10n.ncdAuthorTitle)}</span>` +
    iconButton("closeModal", l10n.ncdClose, "&#x2715;") +
    `</div>` +
    `<label class="ncdField"><span>${escapeHtml(l10n.ncdAuthorName)}</span>` +
    `<input id="ncdAuthorName" type="text" autocomplete="off" value="${escapeHtml(form.name)}"></label>` +
    `<label class="ncdField"><span>${escapeHtml(l10n.ncdAuthorEmail)}</span>` +
    `<input id="ncdAuthorEmail" type="email" autocomplete="off" value="${escapeHtml(form.email)}"></label>` +
    `<div class="ncdScopes">` +
    option("commit", l10n.ncdAuthorThisCommit, l10n.ncdAuthorThisCommitHint) +
    option("local", l10n.ncdAuthorLocal, "git config --local user.name / user.email") +
    option("global", l10n.ncdAuthorGlobal, "git config --global user.name / user.email") +
    `</div>` +
    `<div class="ncdModalFoot">` +
    textButton("resetAuthor", l10n.ncdAuthorReset, l10n.ncdAuthorResetHint) +
    textButton("closeModal", l10n.ncdCancel) +
    `<button class="ncdBtn primary" data-ncd-action="saveAuthor">${escapeHtml(l10n.ncdSave)}</button>` +
    `</div></div>`
  );
}

/** The counter's class for a title: amber past the soft limit, red past the hard one. */
export function titleCounterClass(title: string): string {
  const length = title.trim().length;
  return length > TITLE_HARD_LIMIT ? " over" : length > TITLE_SOFT_LIMIT ? " warn" : "";
}

/** How two commits relate in the loaded history. */
export interface PairRelation {
  /** Commits reachable from newer but not from older; null when not known. */
  ahead: number | null;
  /** Whether older is an ancestor of newer. */
  linear: boolean;
}

/**
 * Counts how two loaded commits relate by walking parents from the newer one.
 * Only the loaded history is walked, so an ancestor beyond it reads as diverged.
 */
export function relatePair(
  older: string,
  newer: string,
  parentsOf: (hash: string) => readonly string[] | undefined
): PairRelation {
  const seen = new Set<string>();
  const stack = [newer];
  let linear = false;
  while (stack.length > 0) {
    const hash = stack.pop()!;
    if (hash === older) {
      linear = true;
      continue;
    }
    if (seen.has(hash)) {
      continue;
    }
    seen.add(hash);
    for (const parent of parentsOf(hash) ?? []) {
      stack.push(parent);
    }
  }
  return { ahead: linear ? seen.size : null, linear };
}

function commitCard(node: GitCommitNode, locale: string): string {
  return (
    `<div class="ncdCard"><div class="ncdRow ncdSpread">` +
    hashChip(node.hash, "goto", l10n.ncdGoToCommit) +
    `<span class="ncdMuted" title="${escapeHtml(absoluteDate(node.date))}">` +
    `${escapeHtml(formatRelativeDate(node.date, locale))}</span></div>` +
    `<div class="ncdCardTitle" title="${escapeHtml(node.message)}">${escapeHtml(split(node.message).title)}</div>` +
    `<div class="ncdMuted">${escapeHtml(node.author)}</div></div>`
  );
}

/** Two commits: older and newer side by side, how they relate, and the diff's counts. */
export function renderPairDock(
  older: GitCommitNode,
  newer: GitCommitNode,
  relation: PairRelation,
  changes: readonly GitFileChange[] | null,
  locale: string
): string {
  const relationText = relation.linear
    ? fill(l10n.ncdAhead, relation.ahead ?? 0)
    : l10n.ncdDiverged;
  const stats =
    changes === null
      ? ""
      : escapeHtml(fill(l10n.ncdFiles, changes.length)) + renderChangedLines(changes);
  return (
    `<div class="ncdDock">` +
    `<div class="ncdRow ncdSpread"><b>${escapeHtml(l10n.ncdComparing)}</b>` +
    iconButton("swap", l10n.ncdSwap, "&#x21C4;") +
    `</div>` +
    `<div class="ncdPair">${commitCard(older, locale)}<span class="ncdArrow">&rarr;</span>${commitCard(
      newer,
      locale
    )}</div>` +
    `<div class="ncdBody">${escapeHtml(relationText)}</div>` +
    `<div class="ncdFoot"><span>${stats}</span><span class="ncdActions">` +
    textButton("copyRange", l10n.ncdCopyRange, `${older.hash.slice(0, SHORT_HASH)}..${newer.hash.slice(0, SHORT_HASH)}`) +
    `</span></div></div>`
  );
}

/** Commits per author, most first, for the many-commits summary. */
export function countAuthors(nodes: readonly GitCommitNode[]): { author: string; email: string; count: number }[] {
  const byAuthor = new Map<string, { author: string; email: string; count: number }>();
  for (const node of nodes) {
    const entry = byAuthor.get(node.author) ?? { author: node.author, email: node.email, count: 0 };
    entry.count++;
    byAuthor.set(node.author, entry);
  }
  return [...byAuthor.values()].sort((a, b) => b.count - a.count);
}

/** Many commits, newest first: count, span, authors, and their titles. */
export function renderManyDock(nodes: readonly GitCommitNode[], contiguous: boolean, locale: string): string {
  const authors = countAuthors(nodes);
  const dates = nodes.map((node) => node.date);
  const from = new Date(Math.min(...dates) * 1000).toLocaleDateString(locale);
  const to = new Date(Math.max(...dates) * 1000).toLocaleDateString(locale);
  const most = authors[0]?.count ?? 1;
  return (
    `<div class="ncdDock">` +
    `<div class="ncdMeta"><span class="ncdStack">` +
    authors
      .slice(0, 4)
      .map((a) => renderDockAvatar(a.author, a.email, null))
      .join("") +
    `</span><div class="ncdWho"><b>${escapeHtml(fill(l10n.ncdCommitsSelected, nodes.length))}</b>` +
    `<span>${escapeHtml(from === to ? from : `${from} → ${to}`)} &middot; ${escapeHtml(
      contiguous ? l10n.ncdContiguous : l10n.ncdNotContiguous
    )}</span></div></div>` +
    `<div class="ncdBars">` +
    authors
      .slice(0, 5)
      .map(
        (a) =>
          `<div class="ncdBar" title="${escapeHtml(a.author)}"><span class="ncdBarName">${escapeHtml(a.author)}</span>` +
          `<span class="ncdTrack"><span style="width:${Math.round((a.count / most) * 100)}%"></span></span>` +
          `<span>${a.count}</span></div>`
      )
      .join("") +
    `</div>` +
    `<ul class="ncdList">` +
    nodes
      .map(
        (node) =>
          `<li data-ncd-action="goto" data-hash="${escapeHtml(node.hash)}">` +
          `<code>${escapeHtml(node.hash.slice(0, SHORT_HASH))}</code>` +
          `<span>${escapeHtml(split(node.message).title)}</span></li>`
      )
      .join("") +
    `</ul>` +
    `<div class="ncdFoot"><span>${escapeHtml(fill(l10n.ncdAuthors, authors.length))}</span>` +
    `<span class="ncdActions">${textButton("copyList", l10n.ncdCopyList)}</span></div></div>`
  );
}

/** The plain-text form of the window's contents, for "Copy as text". */
export function commitDetailsText(details: GitCommitDetails, node: GitCommitNode | undefined): string {
  const sum = sumChanges(details.fileChanges);
  const lines = [
    `commit ${details.hash}`,
    details.parents.length > 0 ? `parents ${details.parents.join(" ")}` : "",
    `Author: ${details.author} <${details.email}>`,
    `Date: ${absoluteDate(details.date)}`,
    details.committer !== "" ? `Committer: ${details.committer}` : "",
    node !== undefined && node.refs.length > 0 ? `Refs: ${node.refs.map((r) => r.name).join(", ")}` : "",
    `Changes: ${details.fileChanges.length} files` +
      (sum === null ? "" : `, +${sum.additions} -${sum.deletions}`),
    "",
    details.body.trimEnd()
  ];
  return lines.filter((line, i) => line !== "" || i === 7).join("\n");
}

/** Every detail of one commit, for the window opened over the whole app. */
export function renderCommitModal(commit: DockCommit): string {
  const { details, node } = commit;
  const message = split(details.body);
  const row = (label: string, value: string, action = "") =>
    `<dt>${escapeHtml(label)}</dt><dd>${value}</dd><span>${action}</span>`;
  const copy = (data: string, type: string) =>
    `<button class="ncdLink" data-ncd-action="copy" data-copy="${escapeHtml(data)}" data-copy-type="${escapeHtml(
      type
    )}">${escapeHtml(l10n.ncdCopy)}</button>`;
  return (
    `<div class="ncdModal" role="dialog" aria-modal="true" aria-labelledby="ncdModalTitle">` +
    `<div class="ncdModalHead"><span id="ncdModalTitle">${escapeHtml(l10n.ncdModalTitle)}</span>` +
    iconButton("closeModal", l10n.ncdClose, "&#x2715;") +
    `</div>` +
    `<div class="ncdModalTitle">${escapeHtml(message.title)}</div>` +
    (message.body === "" ? "" : `<div class="ncdModalBody ncdMarkdown">${renderMarkdown(message.body)}</div>`) +
    `<dl class="ncdKv">` +
    row(l10n.ncdCommit, `<code>${escapeHtml(details.hash)}</code>`, copy(details.hash, "Commit Hash")) +
    (details.parents.length === 0
      ? ""
      : row(
          l10n.ncdParents,
          details.parents.map((p) => hashChip(p, "goto", l10n.ncdGoToCommit)).join(" ")
        )) +
    row(
      l10n.ncdAuthor,
      `${renderDockAvatar(details.author, details.email, commit.avatar, "small")} ${escapeHtml(details.author)}` +
        (details.email === "" ? "" : ` <span class="ncdMuted">&lt;${escapeHtml(details.email)}&gt;</span>`),
      details.email === "" ? "" : copy(details.email, "Author Email")
    ) +
    row(
      l10n.ncdDate,
      `${escapeHtml(absoluteDate(details.date))} <span class="ncdMuted">(${escapeHtml(
        formatRelativeDate(details.date, commit.locale)
      )})</span>`
    ) +
    (details.committer === "" ? "" : row(l10n.ncdCommitter, escapeHtml(details.committer))) +
    (node === undefined || node.refs.length === 0 ? "" : row(l10n.ncdRefs, refPills(node.refs))) +
    row(
      l10n.ncdChanges,
      escapeHtml(fill(l10n.ncdFiles, details.fileChanges.length)) +
        `<span class="ncdChangedLines">${renderChangedLines(details.fileChanges)}</span>`
    ) +
    `</dl>` +
    `<div class="ncdModalFoot">${textButton("copyText", l10n.ncdCopyAsText)}</div>` +
    `</div>`
  );
}
