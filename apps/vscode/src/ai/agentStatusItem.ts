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
  type AgentReport
} from "@an-dr/commits-core-protocol/agentReport";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import * as vscode from "vscode";

import type { Config } from "@/config";
import { EXTENSION_NAME, getCommandId } from "@/constant/const";
import type { GitStatusMonitor } from "@/gitStatusMonitor";

/** Opens the progress view in the Commits tab. */
export const SHOW_PROGRESS_COMMAND = "statusBar.agentProgress";

/** Where an agent reports its work, extensions included. */
const REPORT_FILES = `${REPORT_FOLDER}/progress*.json`;

const NO_REPORT: AgentReport = { files: {} };

/** While work runs, it is read again this often, to notice that it went stale. */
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
  private watcher: vscode.FileSystemWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private report = NO_REPORT;
  private sequence = 0;
  private readonly listeners = new Set<() => void>();
  private readonly strings = createLocalizedStrings(vscode.l10n.t);

  constructor(
    monitor: Pick<GitStatusMonitor, "getStatus" | "onDidChangeStatus">,
    private readonly config: Pick<Config, "showStatusBarItem">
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

  private follow(repo: string | null) {
    if (repo === this.repo) {
      return;
    }
    this.repo = repo;
    this.watcher?.dispose();
    this.watcher = null;
    this.show(NO_REPORT);
    if (repo === null) {
      return;
    }
    const pattern = new vscode.RelativePattern(vscode.Uri.file(repo), REPORT_FILES);
    this.watcher = vscode.workspace.createFileSystemWatcher(pattern);
    this.watcher.onDidCreate(() => void this.read());
    this.watcher.onDidChange(() => void this.read());
    this.watcher.onDidDelete(() => void this.read());
    void this.read();
  }

  private async read() {
    const repo = this.repo;
    if (repo === null) {
      return;
    }
    const sequence = ++this.sequence;
    const report = await readReport(path.join(repo, REPORT_FOLDER));
    if (sequence === this.sequence) {
      this.show(report);
    }
  }

  private show(report: AgentReport) {
    // Whatever is being read is older than this.
    this.sequence++;
    this.report = report;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (Object.keys(report.files).length > 0) {
      this.timer = setTimeout(() => void this.read(), REFRESH_MS);
    }
    this.refresh();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

async function readReport(folder: string): Promise<AgentReport> {
  try {
    const names = (await fs.readdir(folder)).filter(isReportFile);
    const texts = await Promise.all(
      names.map((name) => fs.readFile(path.join(folder, name), "utf8"))
    );
    return { files: Object.fromEntries(names.map((name, index) => [name, texts[index]])) };
  } catch (error) {
    // No folder, or the work ended while it was read: its removal is reported next.
    const gone = error instanceof Error && "code" in error && error.code === "ENOENT";
    return gone
      ? NO_REPORT
      : { files: {}, error: error instanceof Error ? error.message : String(error) };
  }
}

function detailText(details: readonly { readonly name: string; readonly value: string }[]): string {
  return details
    .map(({ name, value }) => (value.includes("\n") ? `${name}:\n${value}` : `${name}: ${value}`))
    .join("\n");
}
