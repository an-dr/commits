import { createViewState as build } from "@an-dr/commits-core-protocol/settings";
import type { GitGraphViewState } from "@an-dr/commits-core-protocol/types";
import { DEFAULT_SETTINGS, TOOLS_KEY, type SettingsDocument } from "./settings-schema";

/** The page's settings from the desktop app's document, which the host has validated. */
export function createViewState(settings: SettingsDocument = DEFAULT_SETTINGS): GitGraphViewState {
  return build(<T>(name: string) => settings.core[`commits.${name}`] as T, {
    canFetchAvatars: true,
    fileIcons: {},
    lastActiveRepo: null,
    locale: globalThis.navigator?.language || "en",
    repos: {},
    timeFormat: settings.app.timeFormat,
    tools: settings.app[TOOLS_KEY],
  });
}
