import type { RepositoryState } from "@an-dr/commits-core-ui-widgets/activityIndicator";
import { toolbarIcon, toolbarIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";
import type { RepositoryHealth, Verdict } from "./standalone-types";

const CROSS = toolbarIcon('<circle cx="8" cy="8" r="6"/><path d="m5.8 5.8 4.4 4.4M10.2 5.8l-4.4 4.4"/>');
const LAST_FETCH = "Behind counts only what the last fetch saw";

/** How each verdict looks, and where a click on it goes; without `click` there is nowhere to go. */
const LOOK: Readonly<Record<Verdict["id"], { readonly icon: string; readonly click?: string }>> = {
  missing: { icon: CROSS },
  "not-a-repo": { icon: CROSS },
  conflicted: {
    icon: toolbarIcon('<path d="M8 2.2 14.4 13.4H1.6z"/><path d="M8 6.6v3M8 11.6h.01"/>'),
    click: "Click to open the conflicts",
  },
  "in-progress": {
    icon: toolbarIcon('<circle cx="8" cy="8" r="6"/><path d="M6.3 5.8v4.4M9.7 5.8v4.4"/>'),
    click: "Click to open the conflicts",
  },
  diverged: {
    icon: toolbarIcon('<path d="M5 13V3.4M2.4 6 5 3.4 7.6 6M11 3v9.6M8.4 10l2.6 2.6 2.6-2.6"/>'),
    click: "Click to go to the branch",
  },
  behind: { icon: toolbarIcon('<path d="M8 3v9.8M4 9l4 3.8L12 9"/>'), click: "Click to go to the branch" },
  dirty: {
    icon: toolbarIcon('<path d="M10.8 3 13 5.2 5.6 12.6 2.8 13.2l.6-2.8z"/>'),
    click: "Click to open the changes",
  },
  ahead: { icon: toolbarIcon('<path d="M8 13V3.2M4 7l4-3.8L12 7"/>'), click: "Click to go to the branch" },
  detached: {
    icon: toolbarIcon('<circle cx="8" cy="8" r="2.6"/><path d="M8 1.6v1.6M8 12.8v1.6M3 3l1.6 1.6M11.4 11.4 13 13"/>'),
    click: "Click to go to HEAD",
  },
  unpublished: {
    icon: toolbarIcon(
      '<path d="M4.6 12.5a2.9 2.9 0 0 1-.3-5.7 3.9 3.9 0 0 1 7.5-.5 3.1 3.1 0 0 1 .2 6.2"/><path d="M8 13.5V8.6M6.2 10.2 8 8.5l1.8 1.7"/>',
    ),
    click: "Click to go to the branch",
  },
  clean: { icon: toolbarIcons.clean },
};

/** What the repository part of the status pill shows for `health`. */
export function healthState({ facts, verdict }: RepositoryHealth, onOpen: () => void): RepositoryState {
  const { icon, click } = LOOK[verdict.id];
  const counts: Partial<Record<Verdict["id"], number>> = {
    conflicted: facts.conflicted,
    behind: facts.behind,
    dirty: facts.changes,
    ahead: facts.ahead,
  };
  const hints = verdict.id === "behind" || verdict.id === "diverged" ? [LAST_FETCH] : [];
  if (click !== undefined) hints.push(click);
  return {
    icon,
    label: verdict.label,
    urgency: verdict.urgency,
    count: counts[verdict.id] ?? 0,
    hints,
    onOpen: click === undefined ? undefined : onOpen,
  };
}
