import * as fs from "node:fs";
import * as path from "node:path";

import type {
  Disposable,
  RootPathsChange,
  WatcherPort,
  WorkspacePort
} from "@an-dr/commits-core-protocol/host/port";
import * as vscode from "vscode";

import { getPathFromUri } from "@/host/hostPaths";

/**
 * Resolves the Git metadata directories for `repoPath` (`.git`, or the target of
 * a `gitdir:` file for submodules and linked worktrees, plus `commondir` when present).
 */
export function resolveGitMetadataDirs(repoPath: string): string[] {
  const dotGit = path.join(repoPath, ".git");
  let gitDir: string;
  try {
    const stat = fs.statSync(dotGit);
    if (stat.isDirectory()) {
      gitDir = dotGit;
    } else if (stat.isFile()) {
      const content = fs.readFileSync(dotGit, "utf8");
      const match = /^gitdir:\s*(.+)$/m.exec(content);
      if (!match) {
        return [];
      }
      gitDir = path.resolve(repoPath, match[1].trim());
    } else {
      return [];
    }
  } catch {
    return [];
  }

  const dirs = [gitDir];
  try {
    const common = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
    if (common !== "") {
      const commonDir = path.resolve(gitDir, common);
      if (commonDir.toLowerCase() !== gitDir.toLowerCase()) {
        dirs.push(commonDir);
      }
    }
  } catch {
    // Standard repositories and submodules have no commondir file.
  }
  return dirs;
}

/** Watches a repository and its Git metadata directories through VS Code's file watcher. */
export const vscodeWatcherPort: WatcherPort = {
  watch(repoPath: string, onChange: (changedPath: string) => void): Disposable {
    const watchers: vscode.FileSystemWatcher[] = [];
    const normalizedRepo = repoPath.replace(/\\/g, "/").replace(/\/+$/, "");

    const bind = (
      watcher: vscode.FileSystemWatcher,
      mapPath: (uri: vscode.Uri) => string | null
    ) => {
      const report = (uri: vscode.Uri) => {
        const mapped = mapPath(uri);
        if (mapped !== null) {
          onChange(mapped);
        }
      };
      watcher.onDidCreate(report);
      watcher.onDidChange(report);
      watcher.onDidDelete(report);
      watchers.push(watcher);
    };

    // Working tree watcher using RelativePattern so external/multi-root paths work reliably.
    bind(
      vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(vscode.Uri.file(repoPath), "**")
      ),
      (uri) => getPathFromUri(uri)
    );

    // Explicit watchers on Git metadata directories (covers submodules, linked worktrees,
    // and `.git` updates that workspace-level files.watcherExclude can suppress).
    for (const metaDir of resolveGitMetadataDirs(repoPath)) {
      const metaPrefix = `${metaDir.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
      const metaPrefixLower = metaPrefix.toLowerCase();
      bind(
        vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(vscode.Uri.file(metaDir), "**")
        ),
        (uri) => {
          const full = getPathFromUri(uri);
          if (!full.toLowerCase().startsWith(metaPrefixLower)) {
            return null;
          }
          const rel = full.slice(metaPrefix.length);
          return rel === "" ? null : `${normalizedRepo}/.git/${rel}`;
        }
      );
    }

    return {
      dispose() {
        for (const watcher of watchers) {
          watcher.dispose();
        }
      }
    };
  }
};

/**
 * Answers "where is the user working" from the editor, which is the closest
 * VS Code equivalent of a standalone client's repository selector.
 */
export const vscodeWorkspacePort: WorkspacePort = {
  getRootPaths(): string[] {
    return (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath);
  },

  onDidChangeRootPaths(listener: (change: RootPathsChange) => void): Disposable {
    return vscode.workspace.onDidChangeWorkspaceFolders((event) =>
      listener({
        added: event.added.map((folder) => folder.uri.fsPath),
        removed: event.removed.map((folder) => folder.uri.fsPath)
      })
    );
  },

  getActiveRepoHint(): string | null {
    return vscode.window.activeTextEditor?.document.uri.fsPath ?? null;
  },

  onDidChangeActiveRepoHint(listener: () => void): Disposable {
    return vscode.window.onDidChangeActiveTextEditor?.(listener) ?? { dispose: () => {} };
  }
};
