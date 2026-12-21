import { readAgentReport, type AgentReport } from "@an-dr/commits-core-protocol/agentReport";
import { AgentStatus } from "@an-dr/commits-core-ui-widgets/agentStatus";
import { ProgressView } from "@an-dr/commits-core-ui-widgets/progressView";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";

/** While work is shown, its age is brought up to date this often. */
const REFRESH_MS = 30_000;

/**
 * Keeps what the host last said about an AI agent's work, shows it in the main
 * bar, and opens the progress view over the graph.
 */
export class AgentProgressController {
  private readonly status: AgentStatus;
  private report: AgentReport = { files: {} };
  private timer: number | null = null;
  private open: { view: ProgressView; root: HTMLElement; returnTo: Element | null } | null = null;

  constructor() {
    this.status = new AgentStatus(
      document.getElementById("agentStatus")!,
      () => this.openView(),
      (action) => sendMessage({ command: "agentInstructions", action })
    );
    sendMessage({ command: "agentProgress" });
  }

  receive(report: AgentReport): void {
    this.report = report;
    this.render();
  }

  private render(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    const now = new Date();
    const progress = readAgentReport(this.report, now);
    this.timer = progress.progress ? window.setTimeout(() => this.render(), REFRESH_MS) : null;
    this.status.render(progress, now, this.report.instructions);
    this.open?.view.render(progress, now);
  }

  openView(): void {
    if (this.open !== null) return;
    const root = document.createElement("div");
    root.tabIndex = -1;
    const view = new ProgressView(root, () => this.closeView());
    // On release, where the page unwinds the graph's own layers: the key that
    // closes this view must not reach them.
    root.addEventListener("keyup", (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      this.closeView();
    });
    this.open = { view, root, returnTo: document.activeElement };
    document.body.append(root);
    const now = new Date();
    view.render(readAgentReport(this.report, now), now);
    root.focus();
    sendMessage({ command: "viewOpen", view: "progress", open: true });
  }

  closeView(): void {
    if (this.open === null) return;
    const { root, returnTo } = this.open;
    this.open = null;
    sendMessage({ command: "viewOpen", view: "progress", open: false });
    if (returnTo instanceof HTMLElement) returnTo.focus();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root.remove();
      return;
    }
    root.classList.add("closing");
    window.setTimeout(() => root.remove(), 140);
  }
}
