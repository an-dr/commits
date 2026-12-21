import {
  viewAgentProgress,
  type AgentProgress,
  type AgentProgressTone
} from "@an-dr/commits-core-protocol/agentProgress";
import type {
  AgentInstructionsAction,
  AgentInstructionsState
} from "@an-dr/commits-core-protocol/agentReport";
import { showContextMenu } from "./contextMenu";
import { l10n } from "./strings";
import { escapeHtml } from "./utils/html";
import { toolbarIcons } from "./utils/icons";
import type { ContextMenuElement } from "./webviewTypes";

/** A question and a problem both need someone; finished reuses the dimmed "stale" visual treatment. */
const URGENCY: Readonly<Record<AgentProgressTone, string>> = {
  finished: "stale",
  working: "working",
  stale: "stale",
  waiting: "advisory",
  unreadable: "advisory"
};

/**
 * The agents part of the status pill: a star and the place in the agent's plan.
 * Blue while the agent works, amber when it has a question or a problem, and
 * shows whether Commits AI instructions are initialised in the repository's
 * AGENTS.md when no work is running. A click opens the progress view;
 * right-click offers the Commits AI instruction actions that fit the
 * repository's state.
 */
export class AgentStatus {
  private instructions: AgentInstructionsState | undefined;

  constructor(
    private readonly button: HTMLElement,
    onOpen: () => void,
    private readonly onInstructionsAction?: (action: AgentInstructionsAction) => void
  ) {
    this.button.addEventListener("click", onOpen);
    this.button.addEventListener("contextmenu", (event) => this.onContextMenu(event));
  }

  render(progress: AgentProgress, now: Date, instructions?: AgentInstructionsState): void {
    this.instructions = instructions;
    const view = viewAgentProgress(progress, now, l10n);
    if (view !== null) {
      this.button.hidden = false;
      const urgency = URGENCY[view.tone];
      this.button.dataset.urgency = urgency;
      this.button.innerHTML = urgency === "advisory" ? toolbarIcons.agentAttention : toolbarIcons.agent;
      // The agent wrote what follows, so it is only ever set as text.
      this.button.append(view.counter);
      const label = `${view.line}\n${l10n.agentStatusOpen}`;
      this.button.title = label;
      this.button.setAttribute("aria-label", label);
      return;
    }
    if (instructions === undefined) {
      this.button.hidden = true;
      return;
    }
    this.button.hidden = false;
    const urgency =
      instructions === "missing"
        ? "uninitialized"
        : instructions === "outdated"
          ? "advisory"
          : "normal";
    this.button.dataset.urgency = urgency;
    this.button.innerHTML =
      instructions === "outdated" ? toolbarIcons.agentAttention : toolbarIcons.agent;
    const line =
      instructions === "missing"
        ? l10n.agentStatusNotInitialized
        : instructions === "outdated"
          ? l10n.agentStatusOutdated
          : l10n.agentStatusReady;
    const label = `${line}\n${l10n.agentStatusRightClickHint}`;
    this.button.title = label;
    this.button.setAttribute("aria-label", label);
  }

  private onContextMenu(event: MouseEvent): void {
    const items = this.menuItems();
    if (items.length === 0 || document.getElementById("contextMenu") === null) {
      return;
    }
    showContextMenu(event, items, this.button);
  }

  private menuItems(): ContextMenuElement[] {
    if (this.onInstructionsAction === undefined || this.instructions === undefined) {
      return [];
    }
    const act = this.onInstructionsAction;
    if (this.instructions === "missing") {
      return [{ title: escapeHtml(l10n.agentInstructionsInstall), onClick: () => act("install") }];
    }
    if (this.instructions === "outdated") {
      return [
        { title: escapeHtml(l10n.agentInstructionsUpdate), onClick: () => act("update") },
        { title: escapeHtml(l10n.agentInstructionsDelete), onClick: () => act("delete") }
      ];
    }
    return [{ title: escapeHtml(l10n.agentInstructionsDelete), onClick: () => act("delete") }];
  }
}
