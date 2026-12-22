import type { DateType } from "@an-dr/commits-core-protocol/git";
import type { ConfigChangeEvent, ConfigPort } from "@an-dr/commits-core-protocol/host/port";
import { defaultOf } from "@an-dr/commits-core-protocol/settings";
import type { GitGraphViewState } from "@an-dr/commits-core-protocol/types";

import { EXTENSION_ID } from "@/constant/const";
import { LogLevel } from "@/host/logger";

/** Where extended blame information appears on hover. */
export type BlameHoverMode = "off" | "inline-status" | "inline" | "status";

/** How the working-tree state is shown in the status bar. */
type DirtyIndicator = "+N -M" | "*" | "none";

/**
 * The settings of the extension, resolved through whatever the host supplies.
 * `createConfig` is called once with the host's port.
 */
export function createConfig(port: ConfigPort) {
  /** A setting of the list both products share, or its default. */
  const read = <T>(name: string): T => port.get(EXTENSION_ID, name, defaultOf<T>(name));

  return {
    read,
    dateType: (): DateType => read("dateType"),
    // The desktop app keeps this one among its own settings.
    timeFormat: (): GitGraphViewState["timeFormat"] =>
      port.get(EXTENSION_ID, "timeFormat", "system"),
    maxDepthOfRepoSearch: (): number => read("maxDepthOfRepoSearch"),
    showStatusBarItem: (): boolean => read("showStatusBarItem"),
    statusBarIconOnly: (): boolean => read("statusBarIconOnly"),
    showUncommittedChanges: (): boolean => read("showUncommittedChanges"),
    // The Git executable is the host's business, not this extension's: VS Code
    // keeps it under its own "git" namespace.
    gitPath: (): string => port.get<string | null>("git", "path", null) ?? "git",
    affectsStatusBarIconOnly: (event: ConfigChangeEvent): boolean =>
      event.affects(EXTENSION_ID, "statusBarIconOnly"),

    logLevel: (): LogLevel => read("logLevel"),
    statusBarDirtyIndicator: (): DirtyIndicator => read("statusBarItem.dirtyIndicator"),
    affectsLogLevel: (event: ConfigChangeEvent): boolean => event.affects(EXTENSION_ID, "logLevel"),

    /* Inline blame */

    /**
     * Inline blame is on when either key is set, so the deprecated alias keeps
     * working for anyone who set it before the rename.
     */
    inlineBlameEnabled: (): boolean =>
      read<boolean>("blame.inlineMessageEnabled") || read<boolean>("inlineBlame.enabled"),
    blameInlineMessageFormat: (): string => read("blame.inlineMessageFormat"),
    blameInlineMessageNoCommit: (): string => read("blame.inlineMessageNoCommit"),
    blameInlineMessageMargin: (): number => read("blame.inlineMessageMargin"),
    blameCurrentUserAlias: (): string => read("blame.currentUserAlias"),
    blameIgnoreWhitespace: (): boolean => read("blame.ignoreWhitespace"),
    blameDelay: (): number => read("blame.delayBlame"),
    blameMaxLineCount: (): number => read("blame.maxLineCount"),
    blameExtendedHoverInformation: (): BlameHoverMode => read("blame.extendedHoverInformation"),
    blameDetectMoveOrCopyFromOtherFiles: (): number => read("blame.detectMoveOrCopyFromOtherFiles"),
    affectsBlame: (event: ConfigChangeEvent): boolean =>
      event.affects(EXTENSION_ID, "blame") || event.affects(EXTENSION_ID, "inlineBlame.enabled")
  };
}

export type Config = ReturnType<typeof createConfig>;
