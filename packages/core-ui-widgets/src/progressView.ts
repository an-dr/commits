/**
 * The progress view: what an AI agent has done, does, and will do in the open
 * repository, in place of the graph. It only reads. Every text in it is the
 * agent's, so it is only ever set as text.
 */
import { age } from "@an-dr/commits-core-protocol/age";
import {
  groupItems,
  type AgentFlowItem,
  type AgentItem,
  type AgentProgress,
  type AgentProgressItem,
  type AgentStep,
  type AgentWork
} from "@an-dr/commits-core-protocol/agentProgress";
import { l10n } from "./strings";
import { toolbarIcons } from "./utils/icons";

const PLAN_PARTS_SELECTOR = ".progressParts:not(.progressFlow)";

export class ProgressView {
  private readonly header = element("div", "diffHeader reviewHeader");
  private readonly body = element("div", "progressBody");
  /** While true, the plan list keeps the current step in view as the plan advances. */
  private following = true;
  /** Preserved scroll position of the plan list across redraws when not following. */
  private planScrollTop = 0;
  /** Guards against treating our own programmatic scrollTop writes as manual user scrolls. */
  private programmaticScroll = false;
  private expectedPlanScrollTop = 0;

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
    const prevParts = this.body.querySelector<HTMLElement>(PLAN_PARTS_SELECTOR);
    if (prevParts !== null) {
      this.planScrollTop = prevParts.scrollTop;
    }
    if (progress.error !== undefined) {
      this.body.replaceChildren(notice(l10n.progressUnreadable, progress.error));
    } else if (work === null) {
      this.body.replaceChildren(notice(l10n.progressNone, ""));
    } else {
      this.body.replaceChildren(page(work, this.following, () => this.toggleFollow()));
    }
    this.body.scrollTop = scroll;
    const parts = this.body.querySelector<HTMLElement>(PLAN_PARTS_SELECTOR);
    if (parts !== null) {
      this.bindPlanScroll(parts);
      if (this.following) {
        this.scrollCurrentPartIntoView(parts);
      } else {
        this.setPlanScrollTop(parts, this.planScrollTop);
      }
    }
  }

  private toggleFollow(): void {
    this.following = !this.following;
    this.syncFollowButton();
    if (this.following) {
      const parts = this.body.querySelector<HTMLElement>(PLAN_PARTS_SELECTOR);
      if (parts !== null) {
        this.scrollCurrentPartIntoView(parts);
      }
    }
  }

  private syncFollowButton(): void {
    const button = this.body.querySelector<HTMLButtonElement>(".progressFollowBtn");
    if (button === null) return;
    button.setAttribute("aria-pressed", String(this.following));
    button.classList.toggle("active", this.following);
  }

  private bindPlanScroll(parts: HTMLElement): void {
    parts.addEventListener("scroll", () => {
      if (this.programmaticScroll && Math.abs(parts.scrollTop - this.expectedPlanScrollTop) <= 1) {
        this.programmaticScroll = false;
        return;
      }
      this.programmaticScroll = false;
      this.planScrollTop = parts.scrollTop;
      if (this.following) {
        this.following = false;
        this.syncFollowButton();
      }
    });
  }

  private setPlanScrollTop(parts: HTMLElement, top: number): void {
    this.programmaticScroll = true;
    parts.scrollTop = top;
    this.expectedPlanScrollTop = parts.scrollTop;
    this.planScrollTop = parts.scrollTop;
  }

  private scrollCurrentPartIntoView(parts: HTMLElement): void {
    const current = parts.querySelector<HTMLElement>('.progressPart[data-state="current"]');
    if (current === null) return;
    if (parts.clientHeight > 0) {
      const listRect = parts.getBoundingClientRect();
      const itemRect = current.getBoundingClientRect();
      const itemTop = itemRect.top - listRect.top + parts.scrollTop;
      const itemBottom = itemTop + itemRect.height;
      const viewTop = parts.scrollTop;
      const viewBottom = viewTop + parts.clientHeight;
      if (itemTop < viewTop || itemBottom > viewBottom) {
        const target = Math.max(0, itemTop - (parts.clientHeight - itemRect.height) / 2);
        this.setPlanScrollTop(parts, target);
      }
    } else {
      current.scrollIntoView?.({ block: "nearest" });
    }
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
}

function page(work: AgentWork, following: boolean, onToggleFollow: () => void): HTMLElement {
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

  const plan = planSection(work, following, onToggleFollow);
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
function planSection(work: AgentWork, following: boolean, onToggleFollow: () => void): HTMLElement | null {
  const plan = work.plan ?? [];
  if (plan.length === 0) return work.step ? section(l10n.progressPartCurrent, element("p", "", work.step)) : null;
  const done = plan.filter((part) => part.state === "done").length;
  const counter = l10n.progressPartsDone.replace("{0}", String(done)).replace("{1}", String(plan.length));

  const meter = element("div", "progressMeter");
  meter.setAttribute("aria-hidden", "true");
  const parts = element("ol", "progressParts");
  const names = stepStateNames();
  for (const part of plan) {
    const segment = element("span", "");
    segment.dataset.state = part.state;
    meter.append(segment);
    parts.append(renderStepRow(part, names, part.state === "current" ? work.step : undefined));
  }
  const card = section(l10n.progressPlan, meter, parts);
  const tools = element("span", "progressPlanTools");
  const follow = element("button", following ? "progressFollowBtn active" : "progressFollowBtn", l10n.progressFollow);
  follow.type = "button";
  follow.dataset.action = "follow";
  follow.title = l10n.progressFollowTitle;
  follow.setAttribute("aria-pressed", String(following));
  follow.addEventListener("click", onToggleFollow);
  tools.append(follow, element("span", "progressCounter", counter));
  card.querySelector("h2")!.append(tools);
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

function extensionLines(items: readonly AgentItem[]): HTMLElement {
  const groups = element("div", "progressGroups");
  let pendingText: AgentItem[] = [];
  const flushText = () => {
    if (pendingText.length === 0) return;
    for (const { label, texts } of groupItems(pendingText)) {
      if (label !== null) groups.append(element("h3", "progressLabel", label));
      groups.append(list(texts));
    }
    pendingText = [];
  };
  for (const item of items) {
    if (typeof item !== "string" && "kind" in item) {
      flushText();
      groups.append(item.kind === "flow" ? extensionFlow(item) : extensionProgress(item));
    } else {
      pendingText.push(item);
    }
  }
  flushText();
  return groups;
}

function extensionFlow(item: AgentFlowItem): HTMLElement {
  const wrapper = element("div", "progressExtBlock");
  if (item.label !== undefined) wrapper.append(element("h3", "progressLabel", item.label));
  const steps = element("ol", "progressParts progressFlow");
  const names = stepStateNames();
  for (const step of item.steps) {
    steps.append(renderStepRow(step, names));
  }
  wrapper.append(steps);
  return wrapper;
}

function stepStateNames(): Record<AgentStep["state"], string> {
  return {
    done: l10n.progressPartDone,
    current: l10n.progressPartCurrent,
    next: l10n.progressPartNext
  };
}

function renderStepRow(
  step: AgentStep,
  names: Record<AgentStep["state"], string>,
  detail?: string
): HTMLElement {
  const row = element("li", "progressPart");
  row.dataset.state = step.state;
  const mark = element("span", "progressMark");
  mark.title = names[step.state];
  if (step.state === "done") mark.innerHTML = toolbarIcons.check;
  const text = element("div", "progressPartText");
  const head = element("div", "progressPartHead");
  head.append(element("span", "progressPartName", step.name));
  if (step.status && step.state !== "done") {
    head.append(element("span", "progressPartStatus", step.status));
  }
  text.append(head);
  if (detail) text.append(element("span", "progressStep", detail));
  row.append(mark, text);
  return row;
}

function extensionProgress(item: AgentProgressItem): HTMLElement {
  const wrapper = element("div", "progressExtBlock");
  if (item.label !== undefined) wrapper.append(element("h3", "progressLabel", item.label));
  const pct = Math.min(100, Math.max(0, Math.round((item.done / item.total) * 100)));
  const row = element("div", "progressBarRow");
  const track = element("div", "progressBarTrack");
  track.setAttribute("aria-hidden", "true");
  const fill = element("div", "progressBarFill");
  fill.style.width = `${pct}%`;
  track.append(fill);
  const meta = item.text ? `${item.done}/${item.total} · ${item.text}` : `${item.done}/${item.total}`;
  row.append(track, element("span", "progressBarMeta", meta));
  wrapper.append(row);
  return wrapper;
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
