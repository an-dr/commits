import { DESKTOP_DEFAULTS, SETTINGS, type SettingDefinition } from "@an-dr/commits-core-protocol/settings";

/**
 * The settings document as the page sees it. The host reads, migrates, and
 * validates it (`apps/commits/host/src/backend/settings_doc.rs`), so the page
 * takes what the host sends as it is.
 */

/** A setting as the document's `core` holds it. */
export interface CoreSettingDefinition extends SettingDefinition {
  readonly key: string;
}

/** The stored key of a setting: `commits.vsc.` marks what only the extension uses. */
const keyOf = ({ name, vscodeOnly }: SettingDefinition) => `commits.${vscodeOnly ? "vsc." : ""}${name}`;

export const CORE_SETTING_DEFINITIONS: readonly CoreSettingDefinition[] = SETTINGS.map((setting) => ({
  ...setting,
  key: keyOf(setting),
}));

/** The document's `core` with one setting changed. The setting is one the desktop app uses. */
export function withCoreSetting(settings: SettingsDocument, name: string, value: unknown): SettingsDocument {
  return { ...settings, core: { ...settings.core, [`commits.${name}`]: value } };
}

export type DisplayMode = "system" | "light" | "dark";
/** Hour cycle for the compact commit-time display. "system" reads the OS/browser locale. */
export type TimeFormat = "system" | "12h" | "24h";

/**
 * One external program the app can hand a repository or a diff to.
 *
 * The arguments are templates rather than a command line, because the app
 * passes them to the program as a vector: `{repo}` is the open repository,
 * and `{left}` and `{right}` are the two revisions of a file, which the host
 * writes to temporary files before the tool runs.
 */
export interface ToolSetting {
  readonly name: string;
  readonly command: string;
  /** Arguments for opening the repository; an empty list hides the tool from the button. */
  readonly openArgs: readonly string[];
  /** Arguments for diffing one file; an empty list means this tool does not diff. */
  readonly diffArgs: readonly string[];
}

export type AppSettings = Readonly<Record<string, unknown>> & {
  readonly mode: DisplayMode;
  readonly lightTheme: string;
  readonly darkTheme: string;
  readonly timeFormat: TimeFormat;
  /** Manifest URL checked for a newer version at boot; empty means the latest GitHub release. */
  readonly updateManifestUrl: string;
  /** History searched for a command-line commit or branch. */
  readonly navigationMaxCommits: number;
  /**
   * External tools, in the order the Open in button offers them.
   *
   * Keyed under the `external-tools.` division rather than a bare `tools`, so
   * everything this feature owns reads as one group in the file and in the
   * editor's own section.
   */
  readonly "external-tools.tools": readonly ToolSetting[];
};

/** How many tools the button offers; beyond this the menu stops being a menu. */
export const MAX_TOOLS = 5;

/** The key the tools live under, spelled once. */
export const TOOLS_KEY = "external-tools.tools";

export interface SettingsDocument {
  readonly version: 3;
  readonly core: Readonly<Record<string, unknown>>;
  readonly app: AppSettings;
}

export const DEFAULT_APP_SETTINGS = DESKTOP_DEFAULTS as AppSettings;

/** The tool a fresh install starts with, so that the Open in button is there on the first run. */
export const VS_CODE_TOOL: ToolSetting = DEFAULT_APP_SETTINGS[TOOLS_KEY][0];

/** Which preset a configured tool corresponds to, for the settings editor. */
export function toolPreset(tool: ToolSetting | undefined): "vscode" | "custom" | "none" {
  if (tool === undefined) return "none";
  return tool.command === VS_CODE_TOOL.command &&
    sameArgs(tool.openArgs, VS_CODE_TOOL.openArgs) &&
    sameArgs(tool.diffArgs, VS_CODE_TOOL.diffArgs)
    ? "vscode"
    : "custom";
}

function sameArgs(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

/** What the page uses until the host has sent the document. */
export const DEFAULT_SETTINGS: SettingsDocument = {
  version: 3,
  core: Object.fromEntries(CORE_SETTING_DEFINITIONS.map(({ key, default: value }) => [key, value])),
  app: DEFAULT_APP_SETTINGS,
};
