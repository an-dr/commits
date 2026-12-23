import * as fs from "node:fs/promises";
import * as path from "node:path";

import {
  viewAgentProgress,
  type AgentProgressTone
} from "@an-dr/commits-core-protocol/agentProgress";
import {
  isReportFile,
  readAgentReport,
  REPORT_FOLDER,
  type AgentInstructionsAction,
  type AgentReport
} from "@an-dr/commits-core-protocol/agentReport";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import * as vscode from "vscode";

import type { Config } from "@/config";
import { EXTENSION_NAME, getCommandId } from "@/constant/const";
import { changeAgentInstructions, inspectAgentInstructions } from "@/core/core";
import type { GitStatusMonitor } from "@/gitStatusMonitor";

/** Opens the progress view in the Commits tab. */
export const SHOW_PROGRESS_COMMAND = "statusBar.agentProgress";

const NO_REPORT: AgentReport = { files: {} };

/**
 * Polled instead of watched with `createFileSystemWatcher`: on Windows, a
 * watcher scoped to `.transparent-agent/...` opens a directory handle on
 * `.transparent-agent` itself, blocking deletion (`EBUSY`) when clearing work.
 */
const POLL_MS = 1_500;

/** While work runs, the status bar updates this often even if the file is unchanged, to catch staleness. */
const REFRESH_MS = 60_000;

const ICONS: Readonly<Record<AgentProgressTone, string>> = {
  finished: "$(check)",
  working: "$(sparkle)",
  stale: "$(history)",
  waiting: "$(sparkle)",
  unreadable: "$(warning)"
};

/**
 * Names the work an AI agent reports in the active repository, after the
 * repository and branch items, and tells the Commits tab about it. Absent when
 * no work is running.
 */
export class AgentStatusItem implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly subscriptions: Array<{ dispose(): unknown }>;
  private repo: string | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private report = NO_REPORT;
  private generation = 0;
  private inFlightRead: Promise<void> | null = null;
  private readRequestedAgain = false;
  private instructionsQueue: Promise<unknown> = Promise.resolve();
  private readonly listeners = new Set<() => void>();
  private readonly strings = createLocalizedStrings(vscode.l10n.t);

  constructor(
    monitor: Pick<GitStatusMonitor, "getStatus" | "onDidChangeStatus">,
    private readonly config: Pick<Config, "showStatusBarItem">,
    private readonly pollMs = POLL_MS
  ) {
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99999);
    this.item.name = `${EXTENSION_NAME}: ${vscode.l10n.t("AI Agent")}`;
    this.item.command = getCommandId(SHOW_PROGRESS_COMMAND);
    this.subscriptions = [this.item, monitor.onDidChangeStatus(({ repo }) => this.follow(repo))];
    this.follow(monitor.getStatus().repo);
  }

  public dispose() {
    this.follow(null);
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  /** What was last read. */
  public current(): AgentReport {
    return this.report;
  }

  public onDidChange(listener: () => void): vscode.Disposable {
    this.listeners.add(listener);
    return { dispose: () => this.listeners.delete(listener) };
  }

  /** Shows what was last read, under the settings of now. */
  public refresh() {
    const now = new Date();
    const view = viewAgentProgress(readAgentReport(this.report, now), now, this.strings);
    if (view === null || !this.config.showStatusBarItem()) {
      this.item.hide();
      return;
    }
    this.item.text = `${ICONS[view.tone]} ${view.line}`;
    this.item.tooltip = `${detailText(view.details)}\n\n${this.strings.progressOpenHint}`;
    this.item.backgroundColor =
      view.tone === "waiting" || view.tone === "unreadable"
        ? new vscode.ThemeColor("statusBarItem.warningBackground")
        : undefined;
    this.item.show();
  }

  /** Installs, updates, or removes the Commits AI instructions section in the active repo's AGENTS.md. */
  public applyInstructions(action: AgentInstructionsAction): Promise<string | null> {
    const run = this.instructionsQueue.then(() => this.applyInstructionsNow(action));
    this.instructionsQueue = run.catch(() => undefined);
    return run;
  }

  private async applyInstructionsNow(action: AgentInstructionsAction): Promise<string | null> {
    const repo = this.repo;
    if (repo === null) {
      return "No repository is open.";
    }
    const agentsPath = path.join(repo, "AGENTS.md");
    try {
      let existing: string | null = null;
      try {
        existing = readStrictly(await fs.readFile(agentsPath));
      } catch (error) {
        if (!isEnoent(error)) {
          throw error;
        }
      }
      const changed = changeAgentInstructions(existing, action);
      if ("error" in changed) {
        return changed.error;
      }
      if (changed.text === null) {
        await fs.rm(agentsPath, { force: true });
      } else if (changed.text !== existing) {
        await fs.writeFile(agentsPath, changed.text, "utf8");
      }
      await this.read();
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }

  private follow(repo: string | null) {
    if (repo === this.repo) {
      return;
    }
    this.generation++;
    this.repo = repo;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.show(NO_REPORT);
    if (repo === null) {
      return;
    }
    void this.poll(this.generation);
  }

  private async poll(generation: number): Promise<void> {
    await this.read();
    if (generation !== this.generation || this.repo === null) {
      return;
    }
    this.pollTimer = setTimeout(() => void this.poll(generation), this.pollMs);
  }

  private async read(): Promise<void> {
    if (this.inFlightRead !== null) {
      this.readRequestedAgain = true;
      await this.inFlightRead;
      return;
    }
    const run = this.drainReads();
    this.inFlightRead = run;
    try {
      await run;
    } finally {
      if (this.inFlightRead === run) {
        this.inFlightRead = null;
      }
    }
  }

  private async drainReads(): Promise<void> {
    this.readRequestedAgain = false;
    const repo = this.repo;
    const generation = this.generation;
    if (repo === null) {
      return;
    }
    const report = await readReport(repo);
    if (generation === this.generation && !sameReport(this.report, report)) {
      this.show(report);
    }
    if (this.readRequestedAgain && this.repo !== null) {
      await this.drainReads();
    }
  }

  private show(report: AgentReport) {
    this.report = report;
    this.armRefreshTimer();
    this.refresh();
    for (const listener of this.listeners) {
      listener();
    }
  }

  private armRefreshTimer() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (Object.keys(this.report.files).length > 0 && this.repo !== null) {
      const generation = this.generation;
      this.timer = setTimeout(() => {
        if (generation !== this.generation || this.repo === null) {
          return;
        }
        this.refresh();
        this.armRefreshTimer();
      }, REFRESH_MS);
    }
  }
}

/** The text of a file that is written back, so nothing in it may be lost. */
function readStrictly(file: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(file);
  } catch {
    throw new Error("AGENTS.md is not UTF-8 text, so it is left as it is.");
  }
}

function isEnoent(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readReport(repo: string): Promise<AgentReport> {
  const folder = path.join(repo, REPORT_FOLDER);
  let agentsText: string | null;
  try {
    agentsText = await fs.readFile(path.join(repo, "AGENTS.md"), "utf8");
  } catch {
    agentsText = null;
  }
  const instructions = inspectAgentInstructions(agentsText);
  try {
    const names = (await fs.readdir(folder)).filter(isReportFile);
    const entries = await Promise.all(
      names.map(async (name): Promise<[string, string] | null> => {
        try {
          return [name, await fs.readFile(path.join(folder, name), "utf8")];
        } catch (error) {
          if (isEnoent(error)) {
            return null;
          }
          throw error;
        }
      })
    );
    return {
      files: Object.fromEntries(
        entries.filter((entry): entry is [string, string] => entry !== null)
      ),
      instructions
    };
  } catch (error) {
    // No folder, or the work ended while it was read: its removal is reported next.
    return isEnoent(error)
      ? { files: {}, instructions }
      : {
          files: {},
          error: error instanceof Error ? error.message : String(error),
          instructions
        };
  }
}

function sameReport(a: AgentReport, b: AgentReport): boolean {
  if (a.error !== b.error || a.instructions !== b.instructions) {
    return false;
  }
  const aKeys = Object.keys(a.files);
  const bKeys = Object.keys(b.files);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  return aKeys.every((key) => a.files[key] === b.files[key]);
}

function detailText(details: readonly { readonly name: string; readonly value: string }[]): string {
  return details
    .map(({ name, value }) => (value.includes("\n") ? `${name}:\n${value}` : `${name}: ${value}`))
    .join("\n");
}
