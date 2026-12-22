import type { AgentDecision, AgentItem, AgentProgress, AgentStep, AgentWork } from "./agentProgress";

/** The folder in a repository where an agent reports its work. */
export const REPORT_FOLDER = ".transparent-agent";

/** The id of the temporary section in `AGENTS.md` that says work is running. */
export const WORK_SECTION = "ai-progress";

/** Whether the repository's `AGENTS.md` has the Commits AI instructions section. */
export type AgentInstructionsState = "missing" | "current" | "outdated";

/** An action offered from the AI part of the status pill. */
export type AgentInstructionsAction = "install" | "update" | "delete";

const PROGRESS_FILE = "progress.json";
const FORMAT = 1;

/** Without an update for this long, working agents may have stopped. A waiting one may wait for days. */
const STALE_AFTER_MS = 30 * 60_000;

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|\+00:00)$/;
const EXTENSION_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The files of a repository's report folder as text, by name. A host only
 * passes them on; what they mean is decided here, once for every product.
 */
export interface AgentReport {
  readonly files: Readonly<Record<string, string>>;
  /** Why the folder or a file in it could not be read. */
  readonly error?: string;
  /** Whether the repository's `AGENTS.md` carries the Commits AI instructions section. */
  readonly instructions?: AgentInstructionsState;
}

/** Whether `name`, a file in the report folder, belongs to the report. */
export function isReportFile(name: string): boolean {
  return name === PROGRESS_FILE || (name.startsWith("progress.") && name.endsWith(".json"));
}

/**
 * Reads a report by the Transparent Agent standard (vendor/transparent-agent).
 * An extension that cannot be read is left out; it does not hide the work.
 */
export function readAgentReport(report: AgentReport, now: Date): AgentProgress {
  if (report.error !== undefined) return { error: report.error };
  const text = report.files[PROGRESS_FILE];
  if (text === undefined) return { progress: null };
  try {
    return { progress: readWork(text, report.files, now) };
  } catch (error) {
    return { error: `${REPORT_FOLDER}/${PROGRESS_FILE} ${error instanceof Error ? error.message : String(error)}` };
  }
}

function readWork(text: string, files: AgentReport["files"], now: Date): AgentWork {
  const file = new Fields(parse(text));
  // First, since a later format may change every other field.
  const format = file.value("format");
  if (format !== FORMAT) throw new Error(`has format ${JSON.stringify(format)}, and this version reads format ${FORMAT}`);
  const state = file.oneOf("state", ["working", "waiting", "finished"]);
  const updatedAt = file.time("updatedAt") ?? missing("updatedAt");
  return {
    task: file.text("task") ?? missing("task"),
    doneWhen: conditions(file.value("doneWhen")),
    state,
    updatedAt,
    startedAt: file.time("startedAt"),
    finishedAt: file.time("finishedAt"),
    agent: file.text("agent"),
    plan: file.list("plan", readStep),
    step: file.text("step"),
    waitingFor: file.list("waitingFor", textItem),
    decisions: file.list("decisions", readDecision),
    extensions: (file.list("extensions", textItem) ?? []).flatMap((name) => readExtension(name, files)),
    stale: state === "working" && now.getTime() - Date.parse(updatedAt) > STALE_AFTER_MS,
  };
}

function readExtension(name: string, files: AgentReport["files"]): NonNullable<AgentWork["extensions"]> {
  const text = files[`progress.${name}.json`];
  if (!EXTENSION_NAME.test(name) || text === undefined) return [];
  try {
    const file = new Fields(parse(text));
    return [{ name, title: file.text("title") ?? missing("title"), items: file.list("items", readItem) ?? [] }];
  } catch {
    return [];
  }
}

/** One line, or a list of them, as formats before and after 0.10.0 write it. */
function conditions(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.map(textItem) : wrong("doneWhen");
}

/** A plain line, or a line with when and by whom it was decided. */
function readDecision(item: unknown): AgentDecision {
  if (typeof item === "string") return { text: item };
  const fields = new Fields(item);
  return { text: fields.text("text") ?? missing("text"), at: fields.time("at"), agent: fields.text("agent") };
}

/** Step `status` is only kept for unfinished (`current` / `next`) steps and dropped once `done`. */
function readStep(part: unknown): AgentStep {
  const fields = new Fields(part);
  const state = fields.oneOf("state", ["done", "current", "next"]);
  const status = fields.text("status");
  return {
    name: fields.text("name") ?? missing("name"),
    state,
    ...(status !== undefined && state !== "done" ? { status } : {})
  };
}

function readItem(item: unknown): AgentItem {
  if (typeof item === "string") return item;
  const fields = new Fields(item);
  const kind = fields.text("kind");
  if (kind === undefined) {
    return { label: fields.text("label") ?? missing("label"), text: fields.text("text") ?? missing("text") };
  }
  const label = fields.text("label");
  if (kind === "flow") {
    const steps = fields.list("steps", readStep) ?? missing("steps");
    if (steps.length === 0) wrong("steps");
    return { kind: "flow", ...(label !== undefined ? { label } : {}), steps };
  }
  if (kind === "progress") {
    const done = fields.integer("done", 0);
    const total = fields.integer("total", 1);
    const text = fields.text("text");
    return {
      kind: "progress",
      ...(label !== undefined ? { label } : {}),
      done,
      total,
      ...(text !== undefined ? { text } : {})
    };
  }
  wrong("kind");
}

/** The fields of one JSON object. Reading one that is there with another type fails. */
class Fields {
  private readonly object: Readonly<Record<string, unknown>>;

  constructor(json: unknown) {
    if (typeof json !== "object" || json === null || Array.isArray(json)) throw new Error("cannot be read: not an object");
    this.object = json as Record<string, unknown>;
  }

  value(name: string): unknown {
    return this.object[name];
  }

  text(name: string): string | undefined {
    const value = this.object[name];
    return value === undefined || typeof value === "string" ? value : wrong(name);
  }

  integer(name: string, min: number): number {
    const value = this.object[name];
    if (value === undefined) missing(name);
    if (typeof value !== "number" || !Number.isInteger(value) || value < min) wrong(name);
    return value;
  }

  time(name: string): string | undefined {
    const value = this.text(name);
    return value === undefined || (TIME.test(value) && !Number.isNaN(Date.parse(value))) ? value : wrong(name);
  }

  oneOf<const Choice extends string>(name: string, choices: readonly Choice[]): Choice {
    return choices.find((choice) => choice === this.object[name]) ?? wrong(name);
  }

  list<Item>(name: string, read: (item: unknown) => Item): Item[] | undefined {
    const value = this.object[name];
    if (value === undefined) return undefined;
    return Array.isArray(value) ? value.map(read) : wrong(name);
  }
}

function textItem(item: unknown): string {
  return typeof item === "string" ? item : wrong("list item");
}

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("cannot be read: not valid JSON");
  }
}

function missing(name: string): never {
  throw new Error(`cannot be read: "${name}" is missing`);
}

function wrong(name: string): never {
  throw new Error(`cannot be read: "${name}" has a wrong value`);
}
