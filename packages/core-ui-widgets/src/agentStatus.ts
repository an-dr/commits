import {
  viewAgentProgress,
  type AgentProgress,
  type AgentProgressTone
} from "@an-dr/commits-core-protocol/agentProgress";
import { l10n } from "./strings";
import { toolbarIcons } from "./utils/icons";

/** A question and a problem both need someone. */
const URGENCY: Readonly<Record<AgentProgressTone, string>> = {
  finished: "stale",
  working: "working",
  stale: "stale",
  waiting: "advisory",
  unreadable: "advisory"
};

/**
 * The agents part of the status pill: a star and the place in the agent's plan.
 * Blue while the agent works, amber when it has a question or a problem, absent
 * when no work is running. A click asks for the progress view.
 */
export class AgentStatus {
  constructor(
    private readonly button: HTMLElement,
    onOpen: () => void
  ) {
    this.button.addEventListener("click", onOpen);
  }

  render(progress: AgentProgress, now: Date): void {
    const view = viewAgentProgress(progress, now, l10n);
    this.button.hidden = view === null;
    if (view === null) return;
    const urgency = URGENCY[view.tone];
    this.button.dataset.urgency = urgency;
    this.button.innerHTML = urgency === "advisory" ? toolbarIcons.agentAttention : toolbarIcons.agent;
    // The agent wrote what follows, so it is only ever set as text.
    this.button.append(view.counter);
    const label = `${view.line}\n${l10n.agentStatusOpen}`;
    this.button.title = label;
    this.button.setAttribute("aria-label", label);
  }
}
