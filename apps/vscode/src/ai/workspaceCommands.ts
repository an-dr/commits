import { isPlaced, type AiAnswer, type ChangedPlugin } from "@an-dr/commits-core-protocol/aiSetup";
import * as vscode from "vscode";

import type { BonesAi } from "@/ai/bonesAi";
import { showErrorMessage } from "@/utils";

type Runner = Pick<BonesAi, "run" | "plugins" | "unavailable">;

/**
 * The commands that put skills for AI agents into one workspace and take them
 * out again. They change nothing outside it.
 */
export function createAiCommands(bonesAi: Runner) {
  return {
    addAiSupport: async () => {
      const root = await pickWorkspace(bonesAi);
      if (root === null) {
        return;
      }
      const args = (edited: boolean) => [
        "install",
        ...operands(bonesAi, root),
        ...(edited ? ["--overwrite-edited"] : [])
      ];
      const done = await runWithEdited(bonesAi, args, vscode.l10n.t("Replace Them"));
      if (!done) {
        return;
      }
      const open = vscode.l10n.t("Open AGENTS.md");
      const answer = await vscode.window.showInformationMessage(
        vscode.l10n.t("AI agents that open this workspace now find the skills through AGENTS.md."),
        open
      );
      if (answer === open) {
        const file = vscode.Uri.joinPath(vscode.Uri.file(root), "AGENTS.md");
        await vscode.window.showTextDocument(file);
      }
    },

    removeAiSupport: async () => {
      const root = await pickWorkspace(bonesAi);
      if (root === null) {
        return;
      }
      const found = await bonesAi.run(["inspect", ...operands(bonesAi, root)]);
      const error = errorOf(found);
      if (error !== null) {
        await showErrorMessage(vscode.l10n.t("AI support is not available: {0}", error));
        return;
      }
      if (!(found.installed ?? []).some(isPlaced)) {
        await vscode.window.showInformationMessage(
          vscode.l10n.t("Commits has added no AI support to this workspace.")
        );
        return;
      }
      const args = (edited: boolean) => [
        "uninstall",
        ...operands(bonesAi, root),
        ...(edited ? ["--remove-edited"] : [])
      ];
      const done = await runWithEdited(bonesAi, args, vscode.l10n.t("Remove Them"));
      if (done) {
        await vscode.window.showInformationMessage(
          vscode.l10n.t("The AI support was removed from this workspace.")
        );
      }
    }
  };
}

async function pickWorkspace(bonesAi: Runner): Promise<string | null> {
  const platform = bonesAi.unavailable();
  if (platform !== null) {
    await showErrorMessage(
      vscode.l10n.t(
        "AI support is available on Windows (x64, ARM64) and Linux (x64), not on {0}.",
        platform
      )
    );
    return null;
  }
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.length === 0) {
    await showErrorMessage(vscode.l10n.t("Open a folder first: AI support is added to it."));
    return null;
  }
  const folder = folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick();
  return folder?.uri.fsPath ?? null;
}

/** Every skill in one go: they are one set, so there is nothing to pick. */
function operands(bonesAi: Runner, root: string): string[] {
  const plugins = [...bonesAi.plugins().values()].flatMap((folder) => ["--plugin", folder]);
  return [...plugins, "--target", "workspace", "--workspace", root];
}

/**
 * Runs `args(false)`, and `args(true)` too if the user gives up the edits that
 * kept skills from changing. Says what failed; resolves to whether nothing did.
 */
async function runWithEdited(
  bonesAi: Runner,
  args: (edited: boolean) => string[],
  proceed: string
): Promise<boolean> {
  let answer = await bonesAi.run(args(false));
  const kept = keptEdited(answer.changed ?? []);
  if (errorOf(answer) === null && kept.length > 0) {
    const choice = await vscode.window.showWarningMessage(
      vscode.l10n.t("These skills were edited and are kept as they are: {0}", kept.join(", ")),
      proceed
    );
    if (choice === proceed) {
      answer = await bonesAi.run(args(true));
    }
  }
  const error = errorOf(answer);
  if (error !== null) {
    await showErrorMessage(vscode.l10n.t("The AI support was not changed completely: {0}", error));
  }
  return error === null;
}

function keptEdited(changed: readonly ChangedPlugin[]): string[] {
  return changed
    .flatMap(({ skills }) => skills)
    .filter(({ action }) => action === "kept-edited")
    .map(({ name }) => name);
}

/** The first failure in an answer, whole or of one plugin. */
function errorOf(answer: AiAnswer): string | null {
  const parts = [...(answer.installed ?? []), ...(answer.changed ?? [])];
  return answer.error ?? parts.find(({ error }) => error !== undefined)?.error ?? null;
}
