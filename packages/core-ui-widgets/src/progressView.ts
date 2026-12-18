/**
 * The progress view: what an AI agent has done, does, and will do in the open
 * repository, in place of the graph. It only reads. Every text in it is the
 * agent's, so it is only ever set as text.
 */
import { age } from "@an-dr/commits-core-protocol/age";
import { groupItems, type AgentProgress, type AgentWork } from "@an-dr/commits-core-protocol/agentProgress";
import { l10n } from "./strings";
import { toolbarIcons } from "./utils/icons";

type PartState = NonNullable<AgentWork["plan"]>[number]["state"];

export class ProgressView {
  private readonly header = element("div", "diffHeader reviewHeader");
  private readonly body = element("div", "progressBody");
  /** The current part last scrolled to, so that a redraw leaves the reader where they are. */
  private shownPart: string | null = null;

  constructor(
    root: HTMLElement,
    private readonly onBack: () => void
  ) {
    // The frame, the header, and the way in and out are the Review view's.
    root.classList.add("reviewView", "progressView");
    root.append(this.header, this.body);
  }

  render(progress: AgentProgress, now: Date): void {
    const work = progress.progress ?? null;
    this.renderHeader(work, progress.error !== undefined, now);
    const scroll = this.body.scrollTop;
    if (progress.error !== undefined) {
      this.body.replaceChildren(notice(l10n.progressUnreadable, progress.error));
    } else if (work === null) {
      this.body.replaceChildren(notice(l10n.progressNone, ""));
    } else {
      this.body.replaceChildren(page(work));
    }
    this.body.scrollTop = scroll;
    this.followCurrentPart();
  }

  private renderHeader(work: AgentWork | null, unreadable: boolean, now: Date): void {
    const back = element("button", "reviewIconText");
    back.dataset.action = "back";
    back.title = l10n.reviewBack;
    back.innerHTML = toolbarIcons.arrowLeft;
    back.append(l10n.reviewBack);
    back.addEventListener("click", this.onBack);
    this.header.replaceChildren(back, element("span", "reviewTitle", l10n.progressTitle));
    if (work === null || unreadable) return;
    const tone = work.stale ? "stale" : work.state;
    const state = {
      working: l10n.progressWorking,
      waiting: l10n.progressWaiting,
      stale: l10n.progressStale,
      finished: l10n.progressFinished
    }[tone];
    const tag = element("span", "progressState", state);
    tag.dataset.tone = tone;
    this.header.append(
      element("span", "reviewMeta", work.agent || l10n.progressAgent),
      tag,
      element("span", "reviewSpacer"),
      element("span", "reviewMeta", l10n.progressUpdated.replace("{0}", () => age(work.updatedAt, now, l10n)))
    );
  }

  private followCurrentPart(): void {
    const current = this.body.querySelector<HTMLElement>('.progressPart[data-state="current"]');
    const name = current?.textContent ?? null;
    // An open question is above the plan, and matters more than the place in it.
    const asked = this.body.querySelector(".progressQuestions") !== null;
    if (!asked && name !== null && name !== this.shownPart) current!.scrollIntoView?.({ block: "nearest" });
    this.shownPart = name;
  }
}

function page(work: AgentWork): HTMLElement {
  const content = element("div", "progressPage");
  content.append(element("h1", "progressTask", work.task));
  const doneWhen = work.doneWhen ?? [];
  if (doneWhen.length === 1) {
    const goal = element("p", "progressGoal");
    goal.append(element("span", "progressLabel", l10n.progressDoneWhen), " ", doneWhen[0]);
    content.append(goal);
  } else if (doneWhen.length > 1) {
    const goal = element("div", "progressGoal");
    goal.append(element("span", "progressLabel", l10n.progressDoneWhen), list(doneWhen));
    content.append(goal);
  }
  const waitingFor = work.waitingFor ?? [];
  if (waitingFor.length > 0) {
    const card = section(l10n.progressWaiting, list(waitingFor));
    card.classList.add("progressQuestions");
    content.append(card);
  }

  const plan = planSection(work);
  const side = element("div", "progressSide");
  if ((work.decisions ?? []).length > 0) side.append(section(l10n.progressDecided, decisionList(work.decisions!)));
  for (const extension of work.extensions ?? []) {
    if (extension.items.length > 0) side.append(section(extension.title, extensionLines(extension.items)));
  }
  const columns = element("div", "progressColumns");
  if (plan !== null) columns.append(plan);
  if (side.childElementCount > 0) columns.append(side);
  content.append(columns);
  return content;
}

/** The plan as one line from what is done to what comes, with the current step in place. */
function planSection(work: AgentWork): HTMLElement | null {
  const plan = work.plan ?? [];
  if (plan.length === 0) return work.step ? section(l10n.progressPartCurrent, element("p", "", work.step)) : null;
  const done = plan.filter((part) => part.state === "done").length;
  const counter = l10n.progressPartsDone.replace("{0}", String(done)).replace("{1}", String(plan.length));

  const meter = element("div", "progressMeter");
  meter.setAttribute("aria-hidden", "true");
  const parts = element("ol", "progressParts");
  const names: Record<PartState, string> = {
    done: l10n.progressPartDone,
    current: l10n.progressPartCurrent,
    next: l10n.progressPartNext
  };
  for (const part of plan) {
    const segment = element("span", "");
    segment.dataset.state = part.state;
    meter.append(segment);

    const row = element("li", "progressPart");
    row.dataset.state = part.state;
    const mark = element("span", "progressMark");
    mark.title = names[part.state];
    if (part.state === "done") mark.innerHTML = toolbarIcons.check;
    const text = element("div", "progressPartText");
    text.append(element("span", "progressPartName", part.name));
    if (part.state === "current" && work.step) text.append(element("span", "progressStep", work.step));
    row.append(mark, text);
    parts.append(row);
  }
  const card = section(l10n.progressPlan, meter, parts);
  card.querySelector("h2")!.append(element("span", "progressCounter", counter));
  return card;
}

/** Newest first, each with when and by whom it was decided when the file says so. */
function decisionList(decisions: NonNullable<AgentWork["decisions"]>): HTMLElement {
  const items = element("ul", "progressDecisions");
  for (const decision of [...decisions].reverse()) {
    const item = element("li", "");
    const made = [decision.at ? new Date(decision.at).toLocaleString() : "", decision.agent ?? ""].filter(Boolean);
    if (made.length > 0) item.append(element("span", "progressDecisionMade", made.join(" · ")));
    item.append(element("span", "progressDecisionText", decision.text));
    items.append(item);
  }
  return items;
}

function extensionLines(items: Parameters<typeof groupItems>[0]): HTMLElement {
  const groups = element("div", "progressGroups");
  for (const { label, texts } of groupItems(items)) {
    if (label !== null) groups.append(element("h3", "progressLabel", label));
    groups.append(list(texts));
  }
  return groups;
}

function section(title: string, ...content: HTMLElement[]): HTMLElement {
  const card = element("section", "progressCard");
  card.append(element("h2", "", title), ...content);
  return card;
}

function list(texts: readonly string[]): HTMLElement {
  const lines = element("ul", "progressList");
  lines.append(...texts.map((text) => element("li", "", text)));
  return lines;
}

function notice(title: string, text: string): HTMLElement {
  const card = element("div", "progressNotice");
  card.append(element("p", "", title));
  if (text !== "") card.append(element("p", "reviewMeta", text));
  return card;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ""): HTMLElementTagNameMap[K] {
  const created = document.createElement(tag);
  if (className !== "") created.className = className;
  if (text !== "") created.textContent = text;
  return created;
}
