import { runAction } from "@an-dr/commits-core-backend/coreHost";
import { type AskpassEnvironment, gitClientFactory } from "@an-dr/commits-core-backend/gitClient";
import * as vscode from "vscode";

import { GitStatusMonitor } from "@/gitStatusMonitor";
import { showErrorMessage } from "@/utils";

/** The remote operations exposed as public commands. */
export type RemoteOperation = "fetch" | "pull" | "push";

/** Runs one remote operation, resolving to an error message or null. */
export type RunRemoteOperation = (
  operation: RemoteOperation,
  repo: string,
  env: Readonly<Record<string, string>>
) => Promise<string | null>;

/** Runs fetch, pull, or push so that Git can ask for a password. */
export function runRemoteOperationWithGit(gitPath: () => string): RunRemoteOperation {
  return async (operation, repo, env) => {
    try {
      const client = gitClientFactory(repo, gitPath(), () => env);
      await runAction(client, { command: "remoteOperation", operation });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  };
}

/**
 * Creates the fetch, pull, and push command handlers.
 *
 * Every failure surfaces as a message; none is swallowed. The selected
 * repository's status is refreshed afterwards so the status bar reflects what
 * the operation changed.
 */
export function createRemoteCommands(
  statusMonitor: GitStatusMonitor,
  askpassEnv: AskpassEnvironment,
  run: RunRemoteOperation
) {
  /** Runs the operation and answers with Git's failure text, or null. */
  async function runQuietly(operation: RemoteOperation): Promise<string | null> {
    const repo = statusMonitor.getStatus().repo;
    if (repo === null) {
      return vscode.l10n.t("Select a Git repository before running {0}.", operation);
    }
    const error = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.SourceControl, title: operation },
      () => run(operation, repo, askpassEnv())
    );
    statusMonitor.refreshStatus();
    return error;
  }

  /** The palette and status bar path: failures surface as a notification. */
  async function execute(operation: RemoteOperation) {
    const error = await runQuietly(operation);
    if (error !== null) {
      await showErrorMessage(vscode.l10n.t("Git {0} failed: {1}", operation, error));
    }
  }

  return {
    fetch: () => execute("fetch"),
    pull: () => execute("pull"),
    push: () => execute("push"),
    /** The webview path: the view reports the failure itself. */
    runQuietly
  };
}
