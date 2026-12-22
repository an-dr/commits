import type { SubmoduleView, GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";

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
}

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

/** Runs one call in an instance of its own, so a failed one leaves nothing behind. */
function call<T>(request: { name: string } & Record<string, string>): T {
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

  const input = new TextEncoder().encode(JSON.stringify(request));
  const address = core.allocate(input.length);
  new Uint8Array(core.memory.buffer, address, input.length).set(input);
  let reply: bigint;
  try {
    reply = core.call(address, input.length);
  } catch (cause: unknown) {
    throw new Error(`Commits core, ${request.name}: ${failure ?? String(cause)}`, { cause });
  }
  return JSON.parse(
    text(Number(BigInt.asUintN(32, reply)), Number(BigInt.asUintN(32, reply >> BigInt(32))))
  ) as T;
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

/**
 * Reads `status --porcelain=v2 -z` with the `diff --numstat -z` listings of
 * both sides of the index. `renames` is the listing that pairs unstaged
 * deletions with untracked files, or empty.
 */
export const parseWorkingTreeChanges = (listings: {
  status: string;
  staged: string;
  unstaged: string;
  renames: string;
}) => call<GitWorkingTreeChange[]>({ name: "parseWorkingTreeChanges", ...listings });
