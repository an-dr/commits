import type { GitCommitNode } from "@an-dr/commits-core-protocol/git";
import { DEFAULT_DIFF_SIZE_LIMITS } from "@an-dr/commits-core-protocol/settings";
import type { DiffSizeLimits } from "@an-dr/commits-core-protocol/types";

import { renderAuthorVisualHtml } from "./utils/avatarVisuals";
import { formatIsoDate, formatShortDate, formatShortTime, isSameLocalDay, pad2 } from "./utils/date";
import { abbrevCommit } from "./utils/git";
import { UNCOMMITTED } from "./utils/graphConstants";
import { escapeHtml } from "./utils/html";
import { svgIcons, toolbarIcons } from "./utils/icons";
import { renderTagPill } from "./utils/refPills";
import { widgetSettings } from "./widgetSettings";
import type { AvatarImageCollection, Config } from "./webviewTypes";
import { l10n } from "./strings";

/** What the commit rows need from the view that shows them. */
export interface CommitRowsModel {
  commits: readonly GitCommitNode[];
  /** Hash HEAD resolves to; that row is bold. */
  commitHead: string | null;
  /** Checked-out branch; its label carries the current-branch icon. */
  branchHead: string | null;
  /** Where every message starts when `rowIndent` is omitted. */
  messageIndent: number;
  /** Optional per-row indent, placing each message just past its row's active lanes. */
  rowIndent?: (index: number) => number;
  showDiff?: boolean;
  diffDisplay?: "Size" | "Numbers";
  /** Changed-line limits of the S, M, and L tiers; the defaults when omitted. */
  diffSizeLimits?: DiffSizeLimits;
  showCommitted: boolean;
  showId: boolean;
  config: Config;
  avatars: AvatarImageCollection;
  /** Palette index of a row's graph lane. */
  vertexColour: (index: number) => number;
  /** CSS colour of a row's graph lane. */
  laneColour: (index: number) => string;
}

/**
 * The commit table's HTML: a header row and one row per commit with its ref
 * labels, message, author and date, and abbreviated hash. The graph lanes are
 * drawn by the Graph widget beneath the first column, so rows only leave room.
 */
export function renderCommitRows(m: CommitRowsModel): string {
    const showDiff = m.showDiff === true;
    const diffDisplay = m.diffDisplay ?? "Size";
    let html =
        `<tr id="tableColHeaders"><th class="tableColHeader">${l10n.graph}</th>` +
        (m.showCommitted ? `<th class="tableColHeader committedCol">${l10n.dev}</th>` : "") +
        (m.showId ? `<th class="tableColHeader idCol">${l10n.id}</th>` : "") +
        "</tr>",
      i;
    for (i = 0; i < m.commits.length; i++) {
      let refs = "",
        message = escapeHtml(m.commits[i].message),
        dateTitle = getCommitTitleDate(m.commits[i].date),
        dateCompact = getCompactCommitDate(m.commits[i].date),
        j,
        refName,
        refActive,
        refHtml;
      for (j = 0; j < m.commits[i].refs.length; j++) {
        refName = escapeHtml(m.commits[i].refs[j].name);
        refActive =
          m.commits[i].refs[j].type === "head" &&
          m.commits[i].refs[j].name === m.branchHead;
        refHtml =
          m.commits[i].refs[j].type === "tag"
            ? renderTagPill(m.commits[i].refs[j].name, { draggable: true })
            : // Only the checked-out branch carries an icon; every other label
              // is its name in a rectangle, so the one marked row stands out
              // instead of competing with a glyph on each of its neighbours.
              '<span class="gitRef ' +
              m.commits[i].refs[j].type +
              (refActive ? " active" : "") +
              '" data-name="' +
              refName +
              '"' +
              // Only a local branch can be dragged onto another commit; a
              // remote-tracking ref moves when its remote does, not when we
              // say so.
              (m.commits[i].refs[j].type === "head"
                ? ' data-drag-ref-type="branch" data-drag-ref-name="' +
                  refName +
                  '" draggable="true"'
                : "") +
              ">" +
              (refActive ? svgIcons.currentBranch : "") +
              '<span class="gitRefName" data-fullref="' +
              refName +
              '">' +
              refName +
              "</span></span>";
        refs = refActive ? refHtml + refs : refs + refHtml;
      }
      html +=
        "<tr " +
        (m.commits[i].hash !== UNCOMMITTED
          ? 'class="commit' +
            (m.commits[i].hash === m.commitHead ? " head" : "") +
            '" data-hash="' +
            m.commits[i].hash +
            '"'
          : 'class="unsavedChanges"') +
        ' data-find-text="' +
        escapeHtml(
          [
            m.commits[i].message,
            m.commits[i].author,
            m.commits[i].email,
            m.commits[i].hash,
            ...m.commits[i].refs.map((ref) => ref.name)
          ].join(" ")
        ) +
        '" data-id="' +
        i +
        '" data-color="' +
        m.vertexColour(i) +
        // Ref labels, the HEAD dot and the row marker are all drawn in the
        // commit's own lane colour, so the row carries that colour itself.
        '" style="--git-graph-color:' +
        escapeHtml(m.laneColour(i)) +
        '"><td><span class="description" style="padding-left:' +
        (m.rowIndent ? m.rowIndent(i) : m.messageIndent) +
        'px">' +
        refs +
        '<span class="commitMessage">' +
        (m.commits[i].hash === m.commitHead ? "<b>" + message + "</b>" : message) +
        "</span>" +
        (showDiff ? renderDiffStat(m.commits[i], diffDisplay, m.diffSizeLimits ?? DEFAULT_DIFF_SIZE_LIMITS) : "") +
        "</span></td>" +
        (m.showCommitted
          ? '<td class="committedCol text" title="' +
            escapeHtml(m.commits[i].author + " • " + dateTitle) +
            '">' +
            renderAuthorVisualHtml(
              m.config,
              m.commits[i].author,
              m.commits[i].email,
              typeof m.avatars[m.commits[i].email] === "string"
                ? m.avatars[m.commits[i].email]
                : null
            ) +
            '<span class="committedMeta"><span class="committedDate">' +
            escapeHtml(dateCompact) +
            "</span></span></td>"
          : "") +
        (m.showId
          ? '<td class="idCol text" title="' +
            escapeHtml(m.commits[i].hash) +
            '">' +
            (m.commits[i].hash !== UNCOMMITTED
              ? '<button type="button" class="idHashPill" data-hash="' +
                escapeHtml(m.commits[i].hash) +
                '" title="' +
                escapeHtml(l10n.ncdCopyHash + ": " + m.commits[i].hash) +
                '">' +
                abbrevCommit(m.commits[i].hash) +
                "</button>"
              : abbrevCommit(m.commits[i].hash)) +
            "</td>"
          : "") +
        "</tr>";
    }
  return html;
}

/** Full date and time for the committedCol tooltip, independent of the compact display. */
export function getCommitTitleDate(dateVal: number): string {
  const date = new Date(dateVal * 1000);
  const dateStr = formatShortDate(date, widgetSettings().locale);
  const timeStr = pad2(date.getHours()) + ":" + pad2(date.getMinutes());
  return dateStr + " " + timeStr;
}

/**
 * The Dev column's fixed-width display: a commit made today shows a locale-
 * and setting-aware time, so same-day activity reads at a glance; anything
 * older shows an unambiguous, always-10-character ISO date instead, so the
 * column's width never depends on which row is showing.
 */
export function getCompactCommitDate(dateVal: number): string {
  const date = new Date(dateVal * 1000);
  return isSameLocalDay(date, new Date())
    ? formatShortTime(date, widgetSettings().locale, widgetSettings().timeFormat)
    : formatIsoDate(date);
}

/**
 * Buckets a commit's total changed lines into a 4-level size tier (S/M/L/XL).
 * A limit below the one before it is raised to that one, so limits saved out
 * of order still give a tier for every size instead of skipping one.
 */
export function classifyDiffSize(
  totalChangedLines: number,
  limits: DiffSizeLimits = DEFAULT_DIFF_SIZE_LIMITS
): "S" | "M" | "L" | "XL" | null {
  if (totalChangedLines <= 0) return null;
  const small = Math.max(limits.smallToMedium, 1);
  const medium = Math.max(limits.mediumToLarge, small);
  const large = Math.max(limits.largeToXl, medium);
  if (totalChangedLines <= small) return "S";
  if (totalChangedLines <= medium) return "M";
  if (totalChangedLines <= large) return "L";
  return "XL";
}

const SIZE_LEVELS: Record<"S" | "M" | "L" | "XL", number> = { S: 1, M: 2, L: 3, XL: 4 };

/** Four-bar magnitude SVG icon representing S (1 bar) through XL (4 bars). */
function renderDiffSizeIcon(size: "S" | "M" | "L" | "XL"): string {
  const lit = SIZE_LEVELS[size];
  const bars = [
    { x: 1, y: 8, h: 4 },
    { x: 5, y: 6, h: 6 },
    { x: 9, y: 4, h: 8 },
    { x: 13, y: 2, h: 10 }
  ];
  const rects = bars
    .map(
      (b, idx) =>
        `<rect x="${b.x}" y="${b.y}" width="2.6" height="${b.h}" rx="0.8" class="${idx < lit ? "lit" : "dim"}"/>`
    )
    .join("");
  return `<svg class="commitDiffSizeIcon" viewBox="0 0 16 14" width="16" height="14" aria-hidden="true">${rects}</svg>`;
}

/** Stands in for the size of a commit whose files are not on this computer. */
export function renderMissingSize(downloading: boolean): string {
  if (downloading) {
    return (
      `<span class="commitDiffStat"><span class="commitDiffSize downloading" role="img" title="${escapeHtml(l10n.commitSizeDownloading)}">` +
      `${renderDiffSizeIcon("XL")}</span></span>`
    );
  }
  return (
    `<span class="commitDiffStat"><button type="button" class="commitSizeDownload">` +
    `${renderDiffSizeIcon("XL")}${toolbarIcons.download}</button></span>`
  );
}

/** A commit's changed lines, or nothing while they are not known. */
export function renderDiffStat(
  commit: GitCommitNode,
  mode: "Size" | "Numbers",
  limits: DiffSizeLimits
): string {
  if (commit.hash === UNCOMMITTED) {
    return "";
  }
  const adds = commit.additions;
  const dels = commit.deletions;
  if (typeof adds !== "number" && typeof dels !== "number") {
    return "";
  }
  const a = adds ?? 0;
  const d = dels ?? 0;
  const total = a + d;
  if (total <= 0) {
    return "";
  }
  if (mode === "Size") {
    const size = classifyDiffSize(total, limits);
    if (size === null) return "";
    return (
      `<span class="commitDiffStat"><span class="commitDiffSize tone-${size.toLowerCase()}" title="${size} · +${a} -${d} (${total} lines)">${renderDiffSizeIcon(size)}</span></span>`
    );
  }
  return (
    `<span class="commitDiffStat" title="+${a} -${d}">` +
    (a > 0 ? `<span class="changesFileAdd">+${a}</span>` : "") +
    (a > 0 && d > 0 ? " " : "") +
    (d > 0 ? `<span class="changesFileDel">&minus;${d}</span>` : "") +
    "</span>"
  );
}

