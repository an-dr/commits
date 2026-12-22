import type { SubmoduleView } from "@an-dr/commits-core-protocol/models";

import type { GitCommand, GitOutput } from "./gitClient";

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

/** What the core asks its host for while an operation runs. `crates/core/src/system.rs` */
export type CoreRequest =
  | ({ kind: "git" } & GitCommand)
  | { kind: "copyIndex"; gitDir: string }
  | { kind: "filesExist"; paths: string[] };

export type CoreAnswer =
  | ({ kind: "git" } & GitOutput)
  | { kind: "copyIndex"; path: string | null }
  | { kind: "filesExist"; exist: boolean[] };

type Step = { requests: [id: number, request: CoreRequest][] } | { done: unknown };

/** The effective commit identity and the config level each part came from. */
export interface AuthorIdentity {
  name: string;
  email: string;
  nameScope: string | null;
  emailScope: string | null;
}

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

function call<T>(request: { name: string } & Record<string, string>): T {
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
    const answers = await Promise.all(
      step.requests.map(async ([id, request]) => [id, await carryOut(request)])
    );
    step = enter("resume", answers) as Step;
  }
  return step.done as T;
}

/** Upstream of each local branch that has one, keyed by branch name. */
export const parseUpstreams = (output: string) =>
  call<Record<string, string>>({ name: "parseUpstreams", output });

/** Fetch URL of each remote, keyed by remote name. */
export const parseRemotes = (output: string) =>
  call<Record<string, string>>({ name: "parseRemotes", output });

/** Reads `git submodule status --recursive`. */
export const parseSubmoduleEntries = (output: string) =>
  call<SubmoduleView[]>({ name: "parseSubmoduleEntries", output });

/** Reads `git config --show-scope --get-regexp ^user\.(name|email)$`. */
export const parseAuthorIdentity = (output: string) =>
  call<AuthorIdentity>({ name: "parseAuthorIdentity", output });

/** The `git config` calls that write an identity at one level. */
export const authorIdentityArgs = (user: string, email: string, scope: "local" | "global") =>
  call<string[][]>({ name: "authorIdentityArgs", user, email, scope });
