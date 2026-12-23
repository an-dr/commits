import type {
  AgentInstructionsAction,
  AgentInstructionsState
} from "@an-dr/commits-core-protocol/agentReport";
import type { SubmoduleView } from "@an-dr/commits-core-protocol/models";

/**
 * The shared Rust core, compiled to WebAssembly: the Git logic the desktop app
 * links natively. `crates/core-wasm` is the other side. Docs: ADR-028
 */

/** Node.js has this global, but its type comes only with the browser's. */
declare const WebAssembly: {
  Module: new (file: Uint8Array) => object;
  Instance: new (module: object, imports: object) => { exports: unknown };
};

interface CoreExports {
  memory: { buffer: ArrayBuffer };
  allocate(length: number): number;
  call(request: number, length: number): bigint;
  start(operation: number, length: number): bigint;
  resume(answers: number, length: number): bigint;
}

/** One Git command of the shared core. `crates/core/src/system.rs` */
export interface GitCommand {
  args: readonly string[];
  input: string;
  env: Readonly<Record<string, string>>;
  /** The command may ask for a password, so it gets the prompt helper. */
  credentials: boolean;
  timeoutMs: number;
}

/** How a Git command ended. `failure` says why it did not run to its end. */
export interface GitOutput {
  exitCode: number;
  stdout: string;
  stderr: string;
  failure: string | null;
}

/** What the core asks its host for while an operation runs. `crates/core/src/system.rs` */
export type CoreRequest =
  | ({ kind: "git" } & GitCommand)
  | { kind: "copyIndex"; gitDir: string }
  | { kind: "filesExist"; paths: string[] }
  | { kind: "readFile"; path: string; maxBytes: number | null }
  | { kind: "readGitFiles"; paths: string[] }
  | { kind: "listFolder"; path: string }
  | { kind: "writeFile"; path: string; text: string }
  | { kind: "moveFile"; from: string; to: string }
  | { kind: "delete"; path: string };

export type CoreAnswer =
  | ({ kind: "git" } & GitOutput)
  | { kind: "copyIndex"; path: string | null }
  | { kind: "filesExist"; exist: boolean[] }
  | { kind: "readFile"; text: string | null }
  | { kind: "readGitFiles"; texts: (string | null)[] }
  | { kind: "listFolder"; names: string[]; error: string | null }
  | { kind: "writeFile" | "moveFile" | "delete"; error: string | null };

type Step = { requests: [id: number, request: CoreRequest][] } | { done: unknown };

let readFile: (() => Uint8Array) | null = null;
let compiled: object | null = null;

/** Says where the core's file is. It is read and compiled when first needed. */
export function setCoreFile(read: () => Uint8Array): void {
  readFile = read;
  compiled = null;
}

/**
 * An instance of the core, for one call or operation, so that a failed one
 * leaves nothing behind. `name` is what an error names.
 */
function instantiate(name: string) {
  if (compiled === null) {
    if (readFile === null) {
      throw new Error("The Commits core is used before setCoreFile");
    }
    compiled = new WebAssembly.Module(readFile());
  }
  let failure: string | null = null;
  const text = (address: number, length: number) =>
    new TextDecoder().decode(new Uint8Array(core.memory.buffer, address, length));
  const instance = new WebAssembly.Instance(compiled, {
    host: {
      panicked: (address: number, length: number) => {
        failure = text(address, length);
      }
    }
  });
  const core = instance.exports as CoreExports;

  return (entry: "call" | "start" | "resume", request: unknown): unknown => {
    const input = new TextEncoder().encode(JSON.stringify(request));
    let reply: bigint;
    try {
      const address = core.allocate(input.length);
      new Uint8Array(core.memory.buffer, address, input.length).set(input);
      reply = core[entry](address, input.length);
    } catch (cause: unknown) {
      throw new Error(`Commits core, ${name}: ${failure ?? String(cause)}`, { cause });
    }
    return JSON.parse(
      text(Number(BigInt.asUintN(32, reply)), Number(BigInt.asUintN(32, reply >> BigInt(32))))
    );
  };
}

function call<T>(request: { name: string } & Record<string, unknown>): T {
  return instantiate(request.name)("call", request) as T;
}

/**
 * Runs an operation of the core to its end. `carryOut` does what the core asks
 * for and never fails: what went wrong is part of its answer. Requests that the
 * core makes together run at the same time. `name` is what an error names.
 */
export async function runInCore<T>(
  operation: { name: string } & Record<string, unknown>,
  carryOut: (request: CoreRequest) => Promise<CoreAnswer>,
  name = operation.name
): Promise<T> {
  const enter = instantiate(name);
  let step = enter("start", operation) as Step;
  while ("requests" in step) {
    // Each step needs the answers to the one before.
    // eslint-disable-next-line no-await-in-loop
    const answers = await Promise.all(
      step.requests.map(async ([id, request]) => [id, await carryOut(request)])
    );
    step = enter("resume", answers) as Step;
  }
  return step.done as T;
}

/**
 * The reply to a query that could not be answered, so that the page does not
 * wait for one; `null` when the page shows no reply to this message.
 */
export const failedQuery = <T>(message: object, error: string) =>
  call<T | null>({ name: "failedQuery", message, error });

/** Reads `git submodule status --recursive`. */
export const parseSubmoduleEntries = (output: string) =>
  call<SubmoduleView[]>({ name: "parseSubmoduleEntries", output });

/** `agentsMd` is the text of a repository's `AGENTS.md`, or `null` when there is no file. */
export const inspectAgentInstructions = (agentsMd: string | null) =>
  call<AgentInstructionsState>({ name: "inspectAgentInstructions", agentsMd });

/** The text of `AGENTS.md` after the change, `null` when the file is not to exist, or why it cannot be changed. */
export const changeAgentInstructions = (agentsMd: string | null, change: AgentInstructionsAction) =>
  call<{ text: string | null } | { error: string }>({
    name: "changeAgentInstructions",
    agentsMd,
    change
  });

/** Where Gravatar has the picture of an author, and what it sends when it has none. */
export const gravatarUrl = (email: string, unknown: "notFound" | "identicon") =>
  call<string>({ name: "gravatarUrl", email, unknown });
