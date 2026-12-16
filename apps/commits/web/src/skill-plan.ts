import {
  isPlaced,
  type AiAnswer,
  type InspectedPlugin,
  type SkillOffer,
} from "@an-dr/commits-core-protocol/aiSetup";

export type SkillRequest =
  | {
      action: "install";
      plugins: string[];
      targets: string[];
      method: "copy";
      overwriteEdited: boolean;
    }
  | { action: "uninstall"; plugins: string[]; targets: string[]; removeEdited: boolean };

export function hasEdited(found: readonly InspectedPlugin[]): boolean {
  return found.some(({ skills, servers }) => [...skills, ...servers].some(({ state }) => state === "edited"));
}

/**
 * The tools ticked when the window opens: those that have skills, else, for a
 * new installation of the app, every tool present. An installed app without
 * skills ticks nothing, because its user did not want any and may have come to
 * change something else.
 */
export function initialTools(
  offer: SkillOffer,
  found: readonly InspectedPlugin[],
  newInstallation: boolean,
): string[] {
  const having = new Set(found.filter(isPlaced).map(({ target }) => target));
  const ticked = offer.tools.filter(({ id, present }) => (having.size > 0 ? having.has(id) : newInstallation && present));
  return ticked.map(({ id }) => id);
}

/**
 * The requests that give exactly `tools` the skills, always all of them
 * together; none when there is nothing to do.
 */
export function planRequests(
  tools: readonly string[],
  offer: SkillOffer,
  found: readonly InspectedPlugin[],
  replaceEdited: boolean,
): SkillRequest[] {
  const plugins = offer.plugins.map(({ name }) => name);
  const having = new Set(found.filter(isPlaced).map(({ target }) => target));
  const unwanted = [...having].filter((id) => !tools.includes(id));
  const requests: SkillRequest[] = [];
  if (unwanted.length > 0) {
    requests.push({ action: "uninstall", plugins, targets: unwanted, removeEdited: replaceEdited });
  }
  if (tools.length > 0) {
    requests.push({ action: "install", plugins, targets: [...tools], method: "copy", overwriteEdited: replaceEdited });
  }
  return requests;
}

/** Where an update helps, whatever it is that is out of date. */
const OUTDATED: readonly string[] = ["outdated", "renamed", "withdrawn"];

/** Says what state the skills in `tool` are in; nothing when it has none. */
export function describeState(tool: string, found: readonly InspectedPlugin[]): string {
  const entries = found.filter(({ target }) => target === tool);
  const all = entries.flatMap(({ skills, servers }): InspectedPlugin["skills"][number][] => [...skills, ...servers]);
  const has = (...states: readonly string[]) => all.some(({ state }) => states.includes(state));
  const notes: string[] = [];
  // Some but not all: an older version shipped fewer.
  if (has(...OUTDATED) || (entries.some(isPlaced) && has("missing"))) notes.push("Outdated");
  for (const { name, state, version } of all) {
    if (state === "edited") notes.push(`${name}: edited by you`);
    else if (state === "other-version") {
      notes.push(`${name}: another version${version ? ` (${version})` : ""}, not installed by Commits`);
    } else if (state === "foreign") notes.push(`${name}: name taken by a different skill`);
  }
  for (const { error } of entries) {
    if (error !== undefined) notes.push(`Unreadable (${error})`);
  }
  // What needs attention hides what does not.
  if (notes.length > 0) return notes.join(". ");
  if (entries.some(isPlaced)) return "Installed";
  return has("provided") ? "Installed, but not by Commits" : "";
}

export interface ChangeReport {
  readonly summary: string;
  /** What was not done, each with the reason. */
  readonly problems: readonly string[];
}

export function reportChanges(answers: readonly AiAnswer[], offer: SkillOffer): ChangeReport {
  const counts = { installed: 0, updated: 0, removed: 0 };
  const problems: string[] = [];
  for (const answer of answers) {
    if (answer.error !== undefined) problems.push(answer.error);
    for (const entry of answer.changed ?? []) {
      const tool = toolName(entry.target, offer);
      for (const { name, action } of [...entry.skills, ...entry.servers]) {
        if (action === "installed" || action === "updated" || action === "removed") counts[action] += 1;
        else if (action === "kept-edited") problems.push(`${name} in ${tool}: kept, because you edited it`);
        else if (action === "kept-foreign") problems.push(`${name} in ${tool}: left as it is, because Commits did not install it`);
      }
      if (entry.error !== undefined) problems.push(`${entry.plugin} in ${tool}: ${entry.error}`);
    }
  }
  const done = Object.entries(counts).filter(([, count]) => count > 0).map(([action, count]) => `${count} ${action}`);
  const unchanged = problems.length > 0 ? "" : "AI skills are up to date.";
  return { summary: done.length > 0 ? `AI skills: ${done.join(", ")}.` : unchanged, problems };
}

function toolName(id: string, offer: SkillOffer): string {
  return offer.tools.find((tool) => tool.id === id)?.name ?? id;
}
