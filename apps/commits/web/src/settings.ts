import type { GitGraphViewState } from "@an-dr/commits-core-protocol/types";
import {
  DEFAULT_SETTINGS,
  TOOLS_KEY,
  type SettingsDocument,
} from "./settings-schema";

/** Converts validated extension-compatible settings into shared view state. */
export function createViewState(settings: SettingsDocument = DEFAULT_SETTINGS): GitGraphViewState {
  const core = settings.core;
  const value = <T>(key: string): T => core[`commits.${key}`] as T;
  const shortcut = value<string>("keyboardShortcut.refresh");
  return {
    committedVisual: value("repository.commits.committedVisual"),
    avatarMode: value("repository.commits.avatar.mode"),
    avatarSize: value("repository.commits.avatar.size"),
    avatarShape: value("repository.commits.avatar.shape"),
    timeFormat: settings.app.timeFormat,
    fetchAvatars: value("fetchAvatars"),
    fileIcons: {},
    uiDensity: value("uiDensity"),
    refreshShortcutKey: shortcut === "UNASSIGNED" ? null : shortcut.slice(-1).toLowerCase(),
    branchPanelGroupsFirst: value("branchPanel.groupsFirst"),
    commitPanelAutoTabHeight: value("commitPanel.autoTabHeight"),
    experimentalNewGraphVisual: value("experimental.newGraphVisual"),
    branchPanelFlattenSingleChildGroups: value("branchPanel.flattenSingleChildGroups"),
    confirmAbortRepoInProgress: value("dialog.repoInProgress.confirmAbort"),
    columnVisibility: value("repository.commits.columnVisibility"),
    diffDisplay: value("repository.commits.diffDisplay"),
    diffSizeLimits: {
      smallToMedium: value("repository.commits.diffSize.smallToMedium"),
      mediumToLarge: value("repository.commits.diffSize.mediumToLarge"),
      largeToXl: value("repository.commits.diffSize.largeToXl")
    },
    graphColours: value("graphColours"),
    graphStyle: value("graphStyle"),
    initialLoadCommits: value("initialLoadCommits"),
    lastActiveRepo: null,
    loadMoreCommits: value("loadMoreCommits"),
    locale: globalThis.navigator?.language || "en",
    repos: {},
    showCurrentBranchByDefault: value("showCurrentBranchByDefault"),
    tools: settings.app[TOOLS_KEY],
  };
}
