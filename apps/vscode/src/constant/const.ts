/** Identifier shared by commands, views, settings shared with the app, and virtual documents. */
export const EXTENSION_ID = "commits";

/** Settings prefix for settings that exist only in VS Code. */
export const VSCODE_SETTINGS_ID = "commits.vsc";

/** Previous settings prefix for VS Code-only settings, still accepted as a read fallback. */
export const LEGACY_VSCODE_SETTINGS_ID = "commits-vsc";

/** Top-level setting groups that exist only in VS Code and live under `commits.vsc.`. */
const VSCODE_ONLY_SETTINGS = new Set([
  "scmButtons",
  "dateType",
  "maxDepthOfRepoSearch",
  "showStatusBarItem",
  "statusBarIconOnly",
  "showUncommittedChanges",
  "tabIconColourTheme",
  "blame",
  "inlineBlame",
  "logLevel",
  "statusBarItem"
]);

/** Human-readable name displayed by the VS Code user interface. */
export const EXTENSION_NAME = "Commits";

/** Returns the settings prefix a key lives under: `commits.vsc` for VS Code-only keys, else `commits`. */
export function getSettingNamespace(key: string) {
  const group = key.split(".")[0];
  return VSCODE_ONLY_SETTINGS.has(group) ? VSCODE_SETTINGS_ID : EXTENSION_ID;
}

/** Returns an extension-scoped command identifier. */
export function getCommandId(command: string, extensionId = EXTENSION_ID) {
  return `${extensionId}.${command}`;
}

/** Returns an extension-scoped configuration key. */
export function getConfigKey(key: string) {
  return `${getSettingNamespace(key)}.${key}`;
}

/** Returns the virtual-document scheme for an extension identity. */
export function getVirtualDocumentScheme(extensionId = EXTENSION_ID) {
  return extensionId;
}

/** Returns a state key isolated from the legacy extension state shape. */
export function getVersionedStateKey(key: string) {
  return `v2.${key}`;
}
