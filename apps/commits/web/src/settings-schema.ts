import { COMMIT_TABLE_COLUMNS } from "@an-dr/commits-core-protocol/types";
/** Prefix of a core setting both hosts read. */
const SHARED_PREFIX = "commits.";
/** Prefix of a core setting only VSCode Commits reads; the standalone app keeps it. */
const VSCODE_PREFIX = "commits.vsc.";
/** Previous prefix of VSCode Commits-only settings, still migrated on read. */
const LEGACY_VSCODE_PREFIX = "commits-vsc.";
/** The prefix every core key carried in a version 2 document. */
const LEGACY_PREFIX = "an-dr-com-mit-s.";
const COLOUR = /^\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\s*\(\d{1,3},\s*\d{1,3},\s*\d{1,3}\))\s*$/;

type SettingKind = "boolean" | "number" | "string" | "colours" | "columns";
type SettingValue = boolean | number | string | readonly string[] | Readonly<Record<string, boolean>>;

/** One of the groups a settings UI can show core definitions under. */
export type SettingSection =
  | "General"
  | "Toolbar"
  | "Commits Table"
  | "Graph"
  | "Status Bar"
  | "Blame"
  | "Branches"
  | "Experimental";

/** One setting declared by VSCode Commits' manifest. */
export interface CoreSettingDefinition {
  readonly key: `${typeof SHARED_PREFIX | typeof VSCODE_PREFIX}${string}`;
  readonly kind: SettingKind;
  readonly section: SettingSection;
  readonly description: string;
  readonly defaultValue: SettingValue;
  readonly options?: readonly SettingValue[];
  /** False for a key nothing in the standalone app reads -- it still round-trips through
   *  the persisted document, but a settings UI should not show a control for it. */
  readonly standalone: boolean;
}

// Keys meaningful only to VSCode Commits, and so named under VSCODE_PREFIX: its own status bar item,
// inline editor blame, its SCM view's toolbar buttons, and its Node backend's
// repo-search/date-type/uncommitted-changes handling (packages/core-backend/src,
// which the standalone app never invokes -- Docs: Concepts). Verified
// by grepping apps/ and packages/core-ui-* for each key: zero hits
// outside this file for every one of these.
const VSCODE_ONLY_KEYS: ReadonlySet<string> = new Set([
  "scmButtons.fetch",
  "scmButtons.pull",
  "scmButtons.push",
  "dateType",
  "maxDepthOfRepoSearch",
  "showStatusBarItem",
  "statusBarIconOnly",
  "showUncommittedChanges",
  "blame.inlineMessageEnabled",
  "inlineBlame.enabled",
  "blame.inlineMessageFormat",
  "blame.inlineMessageNoCommit",
  "blame.inlineMessageMargin",
  "blame.currentUserAlias",
  "blame.ignoreWhitespace",
  "blame.delayBlame",
  "blame.maxLineCount",
  "blame.extendedHoverInformation",
  "blame.detectMoveOrCopyFromOtherFiles",
  "logLevel",
  "statusBarItem.dirtyIndicator",
]);

const shortcutOptions = ["UNASSIGNED", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `CTRL/CMD + ${letter}`)];
const setting = (
  key: string,
  kind: SettingKind,
  section: SettingSection,
  description: string,
  defaultValue: SettingValue,
  options?: readonly SettingValue[],
): CoreSettingDefinition => ({
  key: `${VSCODE_ONLY_KEYS.has(key) ? VSCODE_PREFIX : SHARED_PREFIX}${key}`,
  kind,
  section,
  description,
  defaultValue,
  options,
  standalone: !VSCODE_ONLY_KEYS.has(key),
});

/** Complete configuration catalog from VSCode Commits' package.json. */
export const CORE_SETTING_DEFINITIONS: readonly CoreSettingDefinition[] = [
  setting("scmButtons.fetch", "boolean", "Toolbar", "Shows the Fetch button in the source control toolbar.", true),
  setting("scmButtons.pull", "boolean", "Toolbar", "Shows the Pull button in the source control toolbar.", true),
  setting("scmButtons.push", "boolean", "Toolbar", "Shows the Push button in the source control toolbar.", true),
  setting("repository.commits.committedVisual", "string", "Commits Table", "How each commit's author is shown in the Committed column: an avatar image or initials.", "Avatar", ["Avatar", "Initials"]),
  setting("repository.commits.avatar.mode", "string", "Commits Table", "Where avatar images come from: fetched online, generated locally, or disabled.", "Auto (Fetched then Pattern)", ["Auto (Fetched then Pattern)", "Fetched Only", "Procedural Pattern", "Disabled"]),
  setting("repository.commits.avatar.size", "string", "Commits Table", "Size of author avatars in the commits table.", "Normal", ["Normal", "Small"]),
  setting("repository.commits.avatar.shape", "string", "Commits Table", "Shape of author avatars in the commits table.", "Circle", ["Circle", "Square"]),
  setting("dateType", "string", "Commits Table", "Which Git date is shown: the author date or the commit date.", "Author Date", ["Author Date", "Commit Date"]),
  setting("fetchAvatars", "boolean", "Commits Table", "Allows fetching author avatar images from Gravatar over the network.", true),
  setting("graphColours", "colours", "Graph", "Colour palette cycled across the commit graph's branch lines.", ["#6ba2f2", "#ca3a7d", "#f3b33e", "#61aea6", "#ac70f7"]),
  setting("graphStyle", "string", "Graph", "Corner style of the commit graph's branch lines: rounded or angular.", "rounded", ["rounded", "angular"]),
  setting("initialLoadCommits", "number", "Graph", "How many commits to load when a repository is first opened.", 300),
  setting("loadMoreCommits", "number", "Graph", "How many additional commits to load each time more are requested.", 100),
  setting("maxDepthOfRepoSearch", "number", "General", "How many folder levels deep to search for repositories; 0 looks at the workspace folder only.", 0),
  setting("showCurrentBranchByDefault", "boolean", "Graph", "Filters the graph to the current branch by default when a repository opens.", false),
  setting("showStatusBarItem", "boolean", "Status Bar", "Shows a Commits item in the status bar.", true),
  setting("statusBarIconOnly", "boolean", "Status Bar", "Shows only an icon in the status bar item, without a text label.", true),
  setting("showUncommittedChanges", "boolean", "Graph", "Shows an entry for uncommitted changes at the top of the commit graph.", true),
  setting("blame.inlineMessageEnabled", "boolean", "Blame", "Shows an inline blame message at the cursor in the editor.", false),
  setting("inlineBlame.enabled", "boolean", "Blame", "Enables the inline blame feature.", false),
  setting("blame.inlineMessageFormat", "string", "Blame", "Template for the inline blame message text.", "Blame ${author.name} (${time.ago})"),
  setting("blame.inlineMessageNoCommit", "string", "Blame", "Inline blame text shown for lines that have not been committed yet.", "Not Committed Yet"),
  setting("blame.inlineMessageMargin", "number", "Blame", "Left margin, in characters, before the inline blame message.", 2),
  setting("blame.currentUserAlias", "string", "Blame", "Name shown for your own commits in blame, in place of your Git author name.", ""),
  setting("blame.ignoreWhitespace", "boolean", "Blame", "Ignores whitespace-only changes when attributing blame.", false),
  setting("blame.delayBlame", "number", "Blame", "Milliseconds to wait after the cursor stops moving before showing inline blame.", 0),
  setting("blame.maxLineCount", "number", "Blame", "Skips inline blame for files with more than this many lines.", 16_384),
  setting("blame.extendedHoverInformation", "string", "Blame", "What extra detail the blame hover shows: status, commit message, both, or neither.", "off", ["off", "inline-status", "inline", "status"]),
  setting("blame.detectMoveOrCopyFromOtherFiles", "number", "Blame", "How hard to look for a line's origin in other files when it was moved or copied.", 0, [0, 1, 2, 3]),
  setting("logLevel", "string", "General", "Minimum severity of log messages written to the output channel.", "Info", ["Debug", "Info", "Warning", "Error"]),
  setting("statusBarItem.dirtyIndicator", "string", "Status Bar", "How uncommitted changes are indicated on the status bar item.", "+N -M", ["+N -M", "*", "none"]),
  setting("branchPanel.groupsFirst", "boolean", "Branches", "Lists branch groups before individual branches in the branches panel.", true),
  setting("commitPanel.autoTabHeight", "number", "General", "Panel height in pixels below which the Commit Panel automatically switches to tabbed cards.", 480),
  setting("experimental.newGraphVisual", "boolean", "Experimental", "Enables experimental compact pill-shaped branch and tag badges in the commit graph.", false),
  setting("branchPanel.flattenSingleChildGroups", "boolean", "Branches", "Collapses a branch group that contains only one branch into that branch.", true),
  setting("dialog.repoInProgress.confirmAbort", "boolean", "General", "Asks for confirmation before aborting an in-progress Git operation (merge, rebase, etc.).", true),
  setting("uiDensity", "string", "General", "Overall spacing and sizing of the interface.", "Normal", ["Big", "Normal", "Compact"]),
  setting("repository.commits.columnVisibility", "columns", "Commits Table", "Which optional columns (Diff, Committed, ID) are shown in the commits table.", { Diff: true, Committed: true, ID: true }),
  setting("repository.commits.diffDisplay", "string", "Commits Table", "How per-commit diff size is shown in the commits table: compact T-shirt size badges (S, M, L, XL) or exact +N -M line counts.", "Size", ["Size", "Numbers"]),
  setting("repository.commits.diffSize.smallToMedium", "number", "Commits Table", "Changed lines above which a commit shows as M instead of S in the Diff column. 100: Google's \"usually a reasonable size\" for a change.", 100),
  setting("repository.commits.diffSize.mediumToLarge", "number", "Commits Table", "Changed lines above which a commit shows as L instead of M in the Diff column. 400: past it, reviewers find fewer defects (SmartBear study).", 400),
  setting("repository.commits.diffSize.largeToXl", "number", "Commits Table", "Changed lines above which a commit shows as XL instead of L in the Diff column. 1000: Google's \"usually too large\" for a change.", 1000),
  setting("keyboardShortcut.refresh", "string", "General", "Keyboard shortcut that refreshes the commit graph.", "CTRL/CMD + R", shortcutOptions),
];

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
  /** History searched for a command-line commit or branch; capped at the graph's own load limit of 2,000. */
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

export const DEFAULT_CORE_SETTINGS: Readonly<Record<string, unknown>> = Object.fromEntries(
  CORE_SETTING_DEFINITIONS.map((definition) => [definition.key, cloneValue(definition.defaultValue)]),
);

/**
 * The tool a fresh install starts with.
 *
 * VS Code is shipped configured rather than merely offered, so the Open in
 * button is there to be found on first run; a machine without `code` on its
 * PATH reports that when the button is used, which is a clearer answer than
 * an app that silently has no such feature.
 */
export const VS_CODE_TOOL: ToolSetting = {
  name: "VS Code",
  command: "code",
  openArgs: ["{repo}"],
  diffArgs: ["--diff", "{left}", "{right}"],
};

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

export const DEFAULT_APP_SETTINGS: AppSettings = {
  mode: "system",
  lightTheme: "paper",
  darkTheme: "graphite",
  timeFormat: "system",
  updateManifestUrl: "",
  navigationMaxCommits: 2_000,
  [TOOLS_KEY]: [VS_CODE_TOOL],
};

export const DEFAULT_SETTINGS: SettingsDocument = {
  version: 3,
  core: DEFAULT_CORE_SETTINGS,
  app: DEFAULT_APP_SETTINGS,
};

/** Parses, migrates, and normalizes a settings document. */
export function parseSettings(json: string): SettingsDocument {
  try {
    return validateSettings(JSON.parse(json) as unknown);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

/** Migrates v1 and v2 and validates known values while preserving unknown keys. */
export function validateSettings(candidate: unknown): SettingsDocument {
  const value = isRecord(candidate) && isRecord(candidate.settings) ? candidate.settings : candidate;
  if (!isRecord(value)) return DEFAULT_SETTINGS;
  if (value.version === 1) return migrateVersionOne(value);
  if ((value.version !== 2 && value.version !== 3) || !isRecord(value.core) || !isRecord(value.app)) return DEFAULT_SETTINGS;

  const stored = value.version === 2
    ? renameLegacyKeys(value.core)
    : renameLegacyVscodeKeys(value.core);
  const core: Record<string, unknown> = { ...stored };
  for (const definition of CORE_SETTING_DEFINITIONS) {
    const candidateValue = stored[definition.key];
    core[definition.key] = validates(definition, candidateValue)
      ? cloneValue(candidateValue as SettingValue)
      : cloneValue(definition.defaultValue);
  }
  const mode = value.app.mode;
  const timeFormat = value.app.timeFormat;
  return {
    version: 3,
    core,
    app: {
      ...value.app,
      mode: mode === "light" || mode === "dark" || mode === "system" ? mode : "system",
      lightTheme: typeof value.app.lightTheme === "string" ? value.app.lightTheme : "paper",
      darkTheme: typeof value.app.darkTheme === "string" ? value.app.darkTheme : "graphite",
      timeFormat: timeFormat === "12h" || timeFormat === "24h" ? timeFormat : "system",
      updateManifestUrl: typeof value.app.updateManifestUrl === "string" ? value.app.updateManifestUrl : "",
      navigationMaxCommits: typeof value.app.navigationMaxCommits === "number" && Number.isFinite(value.app.navigationMaxCommits) && value.app.navigationMaxCommits >= 1 ? Math.floor(value.app.navigationMaxCommits) : 2_000,
      // An absent key is a document written before tools existed, which takes
      // the default; a present empty list is someone who turned the tools off,
      // and stays off. `tools` is read as a fallback for a document written
      // while the key was still un-namespaced.
      [TOOLS_KEY]: readTools(value.app),
    },
  };
}

/** The tools an `app` block declares, whichever spelling of the key it uses. */
function readTools(app: Record<string, unknown>): readonly ToolSetting[] {
  const stored = app[TOOLS_KEY] ?? app.tools;
  return stored === undefined ? DEFAULT_APP_SETTINGS[TOOLS_KEY] : validateTools(stored);
}

/**
 * Keeps the tools that are usable and drops the rest.
 *
 * A malformed entry is dropped on its own rather than resetting the list, the
 * same way an invalid core value falls back without disturbing its neighbours:
 * one mistyped tool should not cost the user the others.
 */
export function validateTools(value: unknown): readonly ToolSetting[] {
  if (!Array.isArray(value)) return [];
  const args = (candidate: unknown): string[] =>
    Array.isArray(candidate) ? candidate.filter((entry): entry is string => typeof entry === "string") : [];
  return value
    .flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.command !== "string" || entry.command === "") return [];
      const name = typeof entry.name === "string" && entry.name !== "" ? entry.name : entry.command;
      return [{ name, command: entry.command, openArgs: args(entry.openArgs), diffArgs: args(entry.diffArgs) }];
    })
    // The cap is enforced here as well as in the editor, so a hand-written
    // file cannot grow a menu the button was never meant to carry.
    .slice(0, MAX_TOOLS);
}

/**
 * Moves version 2's core keys off the prefix they shared with VSCode Commits'
 * old name. A key this catalog does not know is renamed too, as a shared one,
 * so an unknown key still survives the save as it always has.
 */
function renameLegacyKeys(core: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(core).map(([key, value]) => {
    if (key.startsWith(LEGACY_PREFIX)) {
      const name = key.slice(LEGACY_PREFIX.length);
      return [`${VSCODE_ONLY_KEYS.has(name) ? VSCODE_PREFIX : SHARED_PREFIX}${name}`, value];
    }
    if (key.startsWith(LEGACY_VSCODE_PREFIX)) {
      return [`${VSCODE_PREFIX}${key.slice(LEGACY_VSCODE_PREFIX.length)}`, value];
    }
    return [key, value];
  }));
}

/**
 * Moves v3 keys from the former `commits-vsc.` prefix to `commits.vsc.`, letting
 * an already-migrated `commits.vsc.` key take precedence if both appear.
 */
function renameLegacyVscodeKeys(core: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(core)) {
    if (key.startsWith(LEGACY_VSCODE_PREFIX)) {
      const nextKey = `${VSCODE_PREFIX}${key.slice(LEGACY_VSCODE_PREFIX.length)}`;
      if (!(nextKey in core)) result[nextKey] = value;
    } else {
      result[key] = value;
    }
  }
  return result;
}

function migrateVersionOne(value: Record<string, unknown>): SettingsDocument {
  const commitLimit = value.commitLimit;
  const theme = value.theme;
  return {
    ...DEFAULT_SETTINGS,
    core: {
      ...DEFAULT_CORE_SETTINGS,
      [`${SHARED_PREFIX}initialLoadCommits`]: typeof commitLimit === "number" && Number.isFinite(commitLimit) ? commitLimit : 300,
    },
    app: {
      ...DEFAULT_APP_SETTINGS,
      mode: theme === "light" || theme === "dark" || theme === "system" ? theme : "system",
    },
  };
}

function validates(definition: CoreSettingDefinition, value: unknown): boolean {
  if (definition.options !== undefined) return definition.options.some((option) => Object.is(option, value));
  if (definition.kind === "boolean") return typeof value === "boolean";
  if (definition.kind === "number") return typeof value === "number" && Number.isFinite(value);
  if (definition.kind === "string") return typeof value === "string";
  if (definition.kind === "colours") return Array.isArray(value) && value.every((colour) => typeof colour === "string" && COLOUR.test(colour));
  return isRecord(value)
    && Object.keys(value).every((key) => (COMMIT_TABLE_COLUMNS as readonly string[]).includes(key) && typeof value[key] === "boolean");
}

function cloneValue(value: SettingValue): SettingValue {
  if (Array.isArray(value)) return [...value];
  if (isRecord(value)) return { ...value } as Record<string, boolean>;
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
