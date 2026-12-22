import type {
  ConfigChangeEvent,
  ConfigPort,
  Disposable
} from "@an-dr/commits-core-protocol/host/port";
import * as vscode from "vscode";

import { createConfig } from "@/config";
import {
  EXTENSION_ID,
  LEGACY_VSCODE_SETTINGS_ID,
  VSCODE_SETTINGS_ID,
  getSettingNamespace
} from "@/constant/const";

/** Maps the extension namespace onto `commits.` or `commits.vsc.` per key. */
const section = (namespace: string, key: string) =>
  namespace === EXTENSION_ID ? getSettingNamespace(key) : namespace;

/**
 * Every section that may hold a value of a key, the newest name first. A key
 * moves to `commits.` when the desktop app starts to use it too.
 */
const sections = (namespace: string, key: string) =>
  namespace === EXTENSION_ID
    ? [...new Set([section(namespace, key), VSCODE_SETTINGS_ID, LEGACY_VSCODE_SETTINGS_ID])]
    : [namespace];

const inspectExplicit = <T>(configSection: string, key: string): T | undefined => {
  const inspected = vscode.workspace.getConfiguration(configSection).inspect?.<T>(key);
  return [inspected?.workspaceFolderValue, inspected?.workspaceValue, inspected?.globalValue].find(
    (value) => value !== undefined
  );
};

/**
 * Only a value the user set: VS Code reports the manifest default alongside
 * the explicit ones.
 */
function getExplicit<T>(namespace: string, key: string): T | undefined {
  for (const configSection of sections(namespace, key)) {
    const value = inspectExplicit<T>(configSection, key);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

/** Resolves the core's settings against VS Code's configuration. */
export const vscodeConfigPort: ConfigPort = {
  get<T>(namespace: string, key: string, fallback: T): T {
    return (
      getExplicit<T>(namespace, key) ??
      vscode.workspace.getConfiguration(section(namespace, key)).get<T>(key, fallback)
    );
  },

  getExplicit,

  onDidChange(listener: (event: ConfigChangeEvent) => void): Disposable {
    return vscode.workspace.onDidChangeConfiguration((event) =>
      listener({
        affects: (namespace, key) => {
          if (key === undefined) {
            return event.affectsConfiguration(namespace);
          }
          return sections(namespace, key).some((name) =>
            event.affectsConfiguration(`${name}.${key}`)
          );
        }
      })
    );
  }
};

/** The extension's own configuration, resolved through VS Code. */
export const config = createConfig(vscodeConfigPort);
