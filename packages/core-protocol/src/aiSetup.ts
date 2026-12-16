/** What bones' AI setup answers, through its bus module or its `bones-ai` command. */
export interface AiAnswer {
  readonly description?: SkillOffer;
  readonly installed?: readonly InspectedPlugin[];
  readonly changed?: readonly ChangedPlugin[];
  readonly findings?: readonly AiFinding[];
  readonly error?: string;
}

/** Something that keeps an AI tool from loading what was set up. */
export interface AiFinding {
  readonly path: string;
  readonly problem: string;
  readonly fix: string;
  /** The id of the section in `AGENTS.md` it is about. */
  readonly section?: string;
}

export interface SkillOffer {
  readonly plugins: readonly {
    readonly name: string;
    readonly version: string | null;
    readonly description: string;
  }[];
  readonly tools: readonly { readonly id: string; readonly name: string; readonly present: boolean }[];
}

/** One plugin in one tool, as it is there now. */
export interface InspectedPlugin {
  readonly plugin: string;
  readonly target: string;
  readonly skills: readonly {
    readonly name: string;
    readonly state: string;
    /** Of the plugin there, with the state `other-version`. */
    readonly version?: string | null;
  }[];
  readonly servers: readonly { readonly name: string; readonly state: string }[];
  readonly error?: string;
}

/** One plugin in one tool, as a request changed it. */
export interface ChangedPlugin {
  readonly plugin: string;
  readonly target: string;
  readonly skills: readonly { readonly name: string; readonly action: string }[];
  readonly servers: readonly { readonly name: string; readonly action: string }[];
  readonly error?: string;
}

/** States of a skill or server that this plugin placed. */
const PLACED: readonly string[] = ["current", "outdated", "edited", "renamed", "withdrawn"];

export function isPlaced(found: InspectedPlugin): boolean {
  return [...found.skills, ...found.servers].some(({ state }) => PLACED.includes(state));
}
