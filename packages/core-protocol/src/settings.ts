import catalog from "./settings.json";
import type { ColumnVisibility, DiffSizeLimits, GitGraphViewState } from "./types";

/**
 * The settings both products know, from the one list in `settings.json`. The
 * desktop host reads the same file. Docs: Settings
 */

export type SettingValue = boolean | number | string | readonly string[] | Readonly<Record<string, boolean>>;

export interface SettingDefinition {
  /** Without the `commits.` or `commits.vsc.` that a stored key begins with. */
  readonly name: string;
  /** Only the VS Code extension uses it; the desktop app keeps its value. */
  readonly vscodeOnly?: boolean;
  readonly kind: "boolean" | "number" | "string" | "colours" | "columns";
  readonly section: string;
  readonly description: string;
  readonly default: SettingValue;
  readonly options?: readonly SettingValue[];
}

export const SETTINGS = catalog.core as readonly SettingDefinition[];

/** The defaults of the settings that only the desktop app has. */
export const DESKTOP_DEFAULTS = catalog.app;

const byName: ReadonlyMap<string, SettingDefinition> = new Map(
  SETTINGS.map((setting) => [setting.name, setting])
);

/** The default of a setting in the list. Another name is a mistake in the caller. */
export function defaultOf<T>(name: string): T {
  const setting = byName.get(name);
  if (setting === undefined) {
    throw new Error(`"${name}" is not in settings.json`);
  }
  return setting.default as T;
}

/** Reads the line counts at which a commit's size grows. */
const readDiffSizeLimits = (read: <T>(name: string) => T): DiffSizeLimits => ({
  smallToMedium: read("repository.commits.diffSize.smallToMedium"),
  mediumToLarge: read("repository.commits.diffSize.mediumToLarge"),
  largeToXl: read("repository.commits.diffSize.largeToXl")
});

export const DEFAULT_DIFF_SIZE_LIMITS = readDiffSizeLimits(defaultOf);

/** What the page needs beside the settings in the list. */
export type PageContext = Pick<
  GitGraphViewState,
  "fileIcons" | "lastActiveRepo" | "locale" | "repos" | "timeFormat" | "tools"
> & {
  /** False when the host has nowhere to keep author pictures. */
  readonly canFetchAvatars: boolean;
};

const COLOUR = /^\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\s*\(\d{1,3},\s*\d{1,3},\s*\d{1,3}\))\s*$/;

/** Builds the page's settings. `read` returns the stored value of a setting in the list, or its default. */
export function createViewState(
  read: <T>(name: string) => T,
  { canFetchAvatars, ...context }: PageContext
): GitGraphViewState {
  // An object written by hand may name only some of the columns.
  const columns = read<Partial<ColumnVisibility>>("repository.commits.columnVisibility");
  return {
    ...context,
    committedVisual: read("repository.commits.committedVisual"),
    avatarMode: read("repository.commits.avatar.mode"),
    avatarSize: read("repository.commits.avatar.size"),
    avatarShape: read("repository.commits.avatar.shape"),
    fetchAvatars: canFetchAvatars && read<boolean>("fetchAvatars"),
    uiDensity: read("uiDensity"),
    // The page knows that the modifier is Ctrl or Cmd.
    refreshShortcutKey:
      /^CTRL\/CMD \+ ([A-Z])$/.exec(read("keyboardShortcut.refresh"))?.[1].toLowerCase() ?? null,
    branchPanelGroupsFirst: read("branchPanel.groupsFirst"),
    branchPanelFlattenSingleChildGroups: read("branchPanel.flattenSingleChildGroups"),
    commitPanelAutoTabHeight: read("commitPanel.autoTabHeight"),
    experimentalNewGraphVisual: read("experimental.newGraphVisual"),
    confirmAbortRepoInProgress: read("dialog.repoInProgress.confirmAbort"),
    columnVisibility: {
      Diff: columns.Diff !== false,
      Committed: columns.Committed !== false,
      ID: columns.ID !== false
    },
    diffDisplay: read("repository.commits.diffDisplay"),
    diffSizeLimits: readDiffSizeLimits(read),
    // VS Code only marks a wrong colour; it still returns it.
    graphColours: read<string[]>("graphColours").filter((colour) => COLOUR.test(colour)),
    graphStyle: read("graphStyle"),
    initialLoadCommits: read("initialLoadCommits"),
    loadMoreCommits: read("loadMoreCommits"),
    showCurrentBranchByDefault: read("showCurrentBranchByDefault")
  };
}
