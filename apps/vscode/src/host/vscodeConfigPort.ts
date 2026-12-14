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

const inspectExplicit = <T>(configSection: string, key: string): T | undefined => {
  const inspected = vscode.workspace.getConfiguration(configSection).inspect?.<T>(key);
  if (inspected === undefined) {
    return undefined;
  }
  return [inspected.workspaceFolderValue, inspected.workspaceValue, inspected.globalValue].find(
    (value) => value !== undefined
  );
};

/** Resolves the core's settings against VS Code's configuration. */
export const vscodeConfigPort: ConfigPort = {
  get<T>(namespace: string, key: string, fallback: T): T {
    const resolvedSection = section(namespace, key);
    if (resolvedSection === VSCODE_SETTINGS_ID) {
      const explicit = inspectExplicit<T>(resolvedSection, key);
      if (explicit !== undefined) {
        return explicit;
      }
      const legacy = inspectExplicit<T>(LEGACY_VSCODE_SETTINGS_ID, key);
      if (legacy !== undefined) {
        return legacy;
      }
    }
    return vscode.workspace.getConfiguration(resolvedSection).get<T>(key, fallback);
  },

  /**
   * Only a value the user set: VS Code reports the manifest default alongside
   * the explicit ones, and the compatibility reader has to tell them apart.
   */
  getExplicit<T>(namespace: string, key: string): T | undefined {
    const resolvedSection = section(namespace, key);
    const explicit = inspectExplicit<T>(resolvedSection, key);
    if (explicit !== undefined || resolvedSection !== VSCODE_SETTINGS_ID) {
      return explicit;
    }
    return inspectExplicit<T>(LEGACY_VSCODE_SETTINGS_ID, key);
  },

  onDidChange(listener: (event: ConfigChangeEvent) => void): Disposable {
    return vscode.workspace.onDidChangeConfiguration((event) =>
      listener({
        affects: (namespace, key) => {
          if (key === undefined) {
            return event.affectsConfiguration(namespace);
          }
          const resolvedSection = section(namespace, key);
          return (
            event.affectsConfiguration(`${resolvedSection}.${key}`) ||
            (resolvedSection === VSCODE_SETTINGS_ID &&
              event.affectsConfiguration(`${LEGACY_VSCODE_SETTINGS_ID}.${key}`))
          );
        }
      })
    );
  }
};

/** The extension's own configuration, resolved through VS Code. */
export const config = createConfig(vscodeConfigPort);
