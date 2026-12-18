import { age } from "./age";
import type { LocalizedStrings } from "./l10nContract";

/** A choice the agent made on its own; when and by whom, when the file says so. */
export interface AgentDecision {
  readonly text: string;
  readonly at?: string;
  readonly agent?: string;
}

/** One line of an extension. Those with the same label belong together. */
export type AgentItem = string | { readonly label: string; readonly text: string };

/**
 * What an AI agent reports about its work in a repository, by the Transparent
 * Agent standard (vendor/transparent-agent). Every text in it is the agent's:
 * show it as plain text, never run or follow it.
 */
export interface AgentWork {
  readonly task: string;
  /** What will be true at the end, one condition each. */
  readonly doneWhen?: readonly string[];
  /** Finished work is kept for the person to read until they agree to remove it. */
  readonly state: "working" | "waiting" | "finished";
  readonly updatedAt: string;
  readonly startedAt?: string;
  readonly finishedAt?: string;
  readonly agent?: string;
  readonly plan?: readonly {
    readonly name: string;
    readonly state: "done" | "current" | "next";
    readonly status?: string;
  }[];
  readonly step?: string;
  readonly waitingFor?: readonly string[];
  readonly decisions?: readonly AgentDecision[];
  /** What the agent's workflow or tools add, each under a heading of its own. */
  readonly extensions?: readonly { readonly name: string; readonly title: string; readonly items: readonly AgentItem[] }[];
  /** Not updated lately, so the agent may have stopped. */
  readonly stale: boolean;
}

/** A report as read: `progress` is `null` when no work is running. */
export interface AgentProgress {
  readonly progress?: AgentWork | null;
  readonly error?: string;
}

/** How much attention the status asks for, rising. */
export type AgentProgressTone = "finished" | "working" | "stale" | "waiting" | "unreadable";

export interface AgentProgressView {
  readonly tone: AgentProgressTone;
  /** One line for a status bar. */
  readonly line: string;
  /** The place in the plan, such as "2/3", or empty without a plan. */
  readonly counter: string;
  /** What matters at a glance, for a tooltip. The progress view shows the whole report. */
  readonly details: readonly { readonly name: string; readonly value: string }[];
}

/** What to show about `progress`, or `null` when no work is running. */
export function viewAgentProgress(progress: AgentProgress, now: Date, l10n: LocalizedStrings): AgentProgressView | null {
  if (progress.error !== undefined) {
    return {
      tone: "unreadable",
      line: l10n.progressLineUnreadable,
      counter: "",
      details: [{ name: l10n.progressProblem, value: progress.error }],
    };
  }
  const work = progress.progress;
  if (work === undefined || work === null) return null;
  const waitingFor = work.waitingFor ?? [];
  const updated = age(work.state === "finished" ? (work.finishedAt ?? work.updatedAt) : work.updatedAt, now, l10n);
  const tone = work.stale ? "stale" : work.state;
  const doing = `${work.agent || l10n.progressAgent}: ${currentPart(work) || work.task}`;
  const line = {
    working: "{0}",
    waiting: l10n.progressLineWaiting,
    stale: l10n.progressLineStale,
    finished: l10n.progressLineFinished
  }[tone];
  const details = [
    { name: l10n.progressWaiting, value: waitingFor.join("\n") },
    { name: l10n.progressPartCurrent, value: work.step ?? "" },
    { name: l10n.progressUpdatedName, value: work.stale ? fill(l10n.progressUpdatedStale, updated) : updated },
  ];
  return {
    tone,
    line: fill(line, doing, updated),
    counter: planCounter(work),
    details: details.filter(({ value }) => value !== ""),
  };
}

/** Puts `values` in place of `{0}`, `{1}`, ... in one pass, so that the agent's text stays as it is. */
function fill(message: string, ...values: string[]): string {
  return message.replace(/\{(\d)\}/g, (_, index) => values[Number(index)]);
}

/** Items that stand together: under one label, or one line without a label. */
export interface AgentItemGroup {
  readonly label: string | null;
  readonly texts: readonly string[];
}

/** Puts neighbouring items with the same label together, in their order. */
export function groupItems(items: readonly AgentItem[]): AgentItemGroup[] {
  const groups: { label: string | null; texts: string[] }[] = [];
  for (const item of items) {
    const label = typeof item === "string" ? null : item.label;
    const text = typeof item === "string" ? item : item.text;
    const last = groups.at(-1);
    if (last !== undefined && last.label === label) last.texts.push(text);
    else groups.push({ label, texts: [text] });
  }
  return groups;
}

/** The current part of the plan and its place in it, such as "Sorting 2/3". */
function currentPart(work: AgentWork): string {
  const plan = work.plan ?? [];
  const current = plan.find((part) => part.state === "current");
  return current === undefined ? "" : `${current.name} ${planCounter(work)}`;
}

/** The current part's place in the plan; between two parts, how many are done. */
function planCounter(work: AgentWork): string {
  const plan = work.plan ?? [];
  if (plan.length === 0) return "";
  const index = plan.findIndex((part) => part.state === "current");
  return `${index < 0 ? plan.filter((part) => part.state === "done").length : index + 1}/${plan.length}`;
}
