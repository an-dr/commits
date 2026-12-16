import type { AiAnswer, InspectedPlugin, SkillOffer } from "@an-dr/commits-core-protocol/aiSetup";
import { WORK_SECTION } from "@an-dr/commits-core-protocol/agentReport";
import {
  describeState,
  hasEdited,
  initialTools,
  planRequests,
  reportChanges,
  type SkillRequest,
} from "./skill-plan";

/**
 * `ready`: this run is not the installed copy. `staged`: it was installed over
 * an older one, which a restart replaces. `done`: nothing is left to install.
 */
export type InstallStatus = "hidden" | "ready" | "staged" | "done";

type AiRequest = SkillRequest | { action: "describe" | "check" } | { action: "inspect"; targets: string[] };

export type InstallationRequest =
  | { command: "standaloneInstall"; register: boolean }
  | { command: "standaloneRegister" | "standaloneUnregister" | "standaloneRevealInstallation" }
  | { command: "standaloneAi"; requestId: number; request: AiRequest };

/**
 * The one window for all an installation consists of: the app, its
 * registration with the operating system, and the skills for AI tools. The
 * parts run independently, so one that fails leaves the others done.
 */
export class InstallationDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly title: HTMLElement;
  private readonly appState: HTMLElement;
  private readonly folder: HTMLButtonElement;
  private readonly register: HTMLInputElement;
  private readonly skills: HTMLElement;
  private readonly result: HTMLElement;
  private readonly apply: HTMLButtonElement;
  private readonly check: HTMLButtonElement;

  private status: InstallStatus = "hidden";
  private registered = false;
  private offer: SkillOffer | null = null;
  private found: readonly InspectedPlugin[] = [];
  private readonly waiting = new Map<number, (answer: AiAnswer) => void>();
  private nextRequestId = 1;

  /** `agentWorks` says whether an agent reports work in the open repository. */
  constructor(
    private readonly post: (message: InstallationRequest) => void,
    private readonly agentWorks: () => boolean,
  ) {
    this.dialog.id = "standaloneInstallDialog";
    this.dialog.setAttribute("aria-labelledby", "standaloneInstallTitle");
    this.dialog.innerHTML = `<header>
        <h1 id="standaloneInstallTitle"></h1>
        <button type="button" class="standaloneSettingsClose" data-part="close" aria-label="Close">×</button>
      </header>
      <div class="standaloneInstallBody">
        <section>
          <h2>Application</h2>
          <p data-part="app" aria-live="polite"></p>
          <p><button type="button" class="standaloneInstallFolder" data-part="folder"></button></p>
          <label class="standaloneInstallOption">
            <input type="checkbox" data-part="register" checked autofocus>
            <span>Add to the application list and the folder menu</span>
          </label>
        </section>
        <section data-part="skills"></section>
        <div data-part="result" aria-live="polite"></div>
      </div>
      <footer>
        <button type="button" data-part="check">Check for problems</button>
        <button type="button" class="is-primary" data-part="apply"></button>
      </footer>`;
    this.title = this.dialog.querySelector("h1")!;
    this.appState = this.part("app");
    this.folder = this.part("folder");
    this.register = this.part("register");
    this.skills = this.part("skills");
    this.result = this.part("result");
    this.apply = this.part("apply");
    this.check = this.part("check");

    this.part("close").addEventListener("click", () => this.close());
    this.apply.addEventListener("click", () => void this.applyChoice());
    this.folder.addEventListener("click", () => this.post({ command: "standaloneRevealInstallation" }));
    this.check.addEventListener("click", () => void this.checkSkills());
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.close();
    });
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close();
    });
    document.body.append(this.dialog);
  }

  open(): void {
    this.result.replaceChildren();
    if (this.status !== "ready") this.register.checked = this.registered;
    this.dialog.showModal();
    void this.loadSkills();
  }

  /** Takes over what the host says about the app's own installation. */
  update(status: InstallStatus, registered: boolean, version: string, folder: string, message: string): void {
    const changed = status !== this.status || registered !== this.registered;
    this.status = status;
    this.registered = registered;
    const isNew = status === "ready";
    // Until the app is installed, the tick is a wish rather than a fact.
    if (changed && !isNew) this.register.checked = registered;
    this.title.textContent = isNew ? "Install Commits" : "Installation";
    this.apply.textContent = isNew ? "Install" : "Apply";
    this.folder.textContent = folder;
    this.folder.disabled = isNew;
    this.folder.title = isNew ? "" : "Open this folder";
    this.appState.textContent = message || describeApp(status, version);
  }

  receive(requestId: number, answer: AiAnswer): void {
    this.waiting.get(requestId)?.(answer);
    this.waiting.delete(requestId);
  }

  private close(): void {
    if (!this.dialog.open || this.dialog.classList.contains("closing")) return;
    this.dialog.classList.add("closing");
    window.setTimeout(() => {
      this.dialog.classList.remove("closing");
      this.dialog.close();
    }, 130);
  }

  private ask(request: AiRequest): Promise<AiAnswer> {
    const requestId = this.nextRequestId++;
    return new Promise((resolve) => {
      this.waiting.set(requestId, resolve);
      this.post({ command: "standaloneAi", requestId, request });
    });
  }

  private inspect(offer: SkillOffer): Promise<AiAnswer> {
    const present = offer.tools.filter((tool) => tool.present);
    return this.ask({ action: "inspect", targets: present.map(({ id }) => id) });
  }

  private async loadSkills(): Promise<void> {
    this.setBusy(true);
    const described = await this.ask({ action: "describe" });
    const offer = described.description;
    if (offer === undefined || offer.plugins.length === 0) {
      this.offer = null;
      this.skills.replaceChildren(
        element("h2", "AI skills"),
        element("p", described.error ?? "This build ships no skills. Build it with cargo xtask dist to add them."),
      );
      this.setBusy(false);
      return;
    }
    const inspected = await this.inspect(offer);
    this.offer = offer;
    this.found = inspected.installed ?? [];
    this.renderSkills(offer, initialTools(offer, this.found, this.status === "ready"));
    if (inspected.error !== undefined) this.showResult("", [inspected.error]);
    this.setBusy(false);
  }

  private renderSkills(offer: SkillOffer, ticked: readonly string[]): void {
    const tools = document.createElement("div");
    tools.className = "standaloneInstallTools";
    tools.append(...offer.tools.map(({ id, name, present }) =>
      option({
        kind: "tool",
        value: id,
        checked: present && ticked.includes(id),
        disabled: !present,
        name: present ? name : `${name} (not found)`,
        details: [describeState(id, this.found)],
      })));
    const boxes = Array.from(tools.querySelectorAll<HTMLInputElement>("input:enabled"));
    const parts: HTMLElement[] = [
      element("h2", "AI skills"),
      element("p", "Teach your AI coding tools to fix and write code reviews in Commits, and to show you their progress. Skills are copied into each ticked tool's own folder and updated with the app. The instructions file the tool always loads, such as CLAUDE.md or AGENTS.md, gets a section that asks it to report its progress."),
      ...(boxes.length > 1 ? [selectAll(boxes)] : []),
      tools,
    ];
    if (hasEdited(this.found)) {
      parts.push(option({
        kind: "edited",
        value: "",
        checked: false,
        name: "Replace or remove skills you edited",
        details: ["Your edits are lost. Without this, edited skills stay as they are."],
      }));
    }
    this.skills.replaceChildren(...parts);
  }

  private async applyChoice(): Promise<void> {
    this.result.replaceChildren();
    if (this.status === "ready") {
      this.post({ command: "standaloneInstall", register: this.register.checked });
    } else if (this.register.checked !== this.registered) {
      this.post({ command: this.register.checked ? "standaloneRegister" : "standaloneUnregister" });
    }
    const offer = this.offer;
    if (offer === null) return;
    const chosen = this.ticked("tool");
    const requests = planRequests(chosen, offer, this.found, this.ticked("edited").length > 0);
    if (requests.length === 0) return;
    this.setBusy(true);
    const answers = await Promise.all(requests.map((request) => this.ask(request)));
    const inspected = await this.inspect(offer);
    this.found = inspected.installed ?? this.found;
    this.renderSkills(offer, chosen);
    const report = reportChanges(answers, offer);
    this.showResult(report.summary, report.problems);
    this.setBusy(false);
  }

  private async checkSkills(): Promise<void> {
    this.setBusy(true);
    const answer = await this.ask({ action: "check" });
    // Until the work ends, its section in AGENTS.md belongs there.
    const findings = (answer.findings ?? []).filter(({ section }) => section !== WORK_SECTION || !this.agentWorks());
    if (answer.error !== undefined) {
      this.showResult("", [answer.error]);
    } else if (findings.length === 0) {
      this.showResult("No problems found with the skills of your AI tools.", []);
    } else {
      this.showResult("", findings.map(({ path, problem, fix }) => `${path}: ${problem}; ${fix}`));
    }
    this.setBusy(false);
  }

  private showResult(summary: string, problems: readonly string[]): void {
    const parts: HTMLElement[] = [];
    if (summary !== "") parts.push(element("p", summary));
    if (problems.length > 0) {
      const list = document.createElement("ul");
      list.append(...problems.map((problem) => element("li", problem)));
      parts.push(list);
    }
    this.result.replaceChildren(...parts);
    this.result.scrollIntoView({ block: "nearest" });
  }

  private setBusy(busy: boolean): void {
    this.apply.disabled = busy;
    this.check.disabled = busy;
  }

  private ticked(kind: OptionKind): string[] {
    const boxes = this.skills.querySelectorAll<HTMLInputElement>(`input[data-kind="${kind}"]:checked`);
    return Array.from(boxes, (box) => box.value);
  }

  private part<T extends HTMLElement>(name: string): T {
    return this.dialog.querySelector<T>(`[data-part="${name}"]`)!;
  }
}

function describeApp(status: InstallStatus, version: string): string {
  if (status === "ready") return `Version ${version} will be installed for your user account, in this folder:`;
  if (status === "staged") return `Version ${version} is installed in this folder. Restart Commits to use it.`;
  return `Version ${version} is installed in this folder:`;
}

type OptionKind = "all" | "tool" | "edited";

function option(fields: {
  kind: OptionKind;
  value: string;
  checked: boolean;
  disabled?: boolean;
  name: string;
  details: readonly string[];
}): HTMLElement {
  const label = document.createElement("label");
  label.className = "standaloneInstallOption";
  const box = document.createElement("input");
  box.type = "checkbox";
  box.dataset.kind = fields.kind;
  box.value = fields.value;
  box.checked = fields.checked;
  box.disabled = fields.disabled ?? false;
  const text = element("span", fields.name);
  text.append(...fields.details.filter((detail) => detail !== "").map((detail) => element("small", detail)));
  label.append(box, text);
  return label;
}

/** A box that ticks or unticks all of `boxes`, and shows a dash while only some are ticked. */
function selectAll(boxes: readonly HTMLInputElement[]): HTMLElement {
  const label = option({ kind: "all", value: "", checked: false, name: "Select all", details: [] });
  const all = label.querySelector("input")!;
  const follow = () => {
    const ticked = boxes.filter((box) => box.checked).length;
    all.checked = ticked === boxes.length;
    all.indeterminate = ticked > 0 && ticked < boxes.length;
  };
  for (const box of boxes) box.addEventListener("change", follow);
  all.addEventListener("change", () => {
    for (const box of boxes) box.checked = all.checked;
  });
  follow();
  return label;
}

function element(tag: string, text: string): HTMLElement {
  const created = document.createElement(tag);
  created.textContent = text;
  return created;
}
