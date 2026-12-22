# ADR-028: Keep the Git logic in one Rust core

## Problem

The logic behind the page is written twice: in Rust for the desktop app, and in TypeScript for the VS Code extension. Both decide which Git commands to run, turn Git's output into the same page messages, and store reviews in the same files. Every fix has to be made in both, nothing checks that it was, and the copies have drifted: BUG-010, BUG-011, and BUG-012 each exist in one product only.

## Decision

This logic lives in one Rust crate, `crates/core`. The desktop app links it natively; the extension loads it as WebAssembly.

- **The core touches nothing itself.** It takes a page message and returns the reply. It starts no process, opens no file, and uses no thread, clock, or network.
- **It reaches the system through two interfaces that it defines and each host implements:** Git, which runs one command in the repository, and Files, which reads and changes files of the repository. An operation is added only when the core needs it.
- **The interfaces stay inside the open repository.** The core passes relative paths, and the host refuses a path that leads outside.
- **The interfaces are asynchronous,** because Node.js answers later and WebAssembly cannot wait for it.
- **The core holds** the choice, order, and arguments of Git commands, the reading of their output, the checks on values from the page, the replies, and the review storage.
- **Each host keeps** running Git, time limits, caching, password prompts, file watching, settings, and its own interface.
- **The desktop app loads no WebAssembly.** It stays a native bones module, as [ADR-016](ADR-016-replace-wasm-component-with-native-bones-module.md) decided.

The logic moves in steps that each leave both products working and delete the TypeScript they replace. The [roadmap](../../roadmap.md) holds the steps. If its first stage fails its conditions, a new ADR replaces this one.

## Rationale

- What differs between the products, running Git and opening files, is behind the interfaces, so everything else can be the same code.
- A third implementation, with prepared Git answers and files in memory, tests the core without a repository.
- Rust links into the desktop app directly, so that product gains no runtime, and one WebAssembly file serves every platform of the extension.
- The trouble ADR-016 ended came from a JavaScript engine of about 12 MB inside WebAssembly and from calls that blocked the window. Here the file holds only compiled Rust, and nothing waits for Git.

The price is a Rust toolchain for everyone who builds the extension, and errors in the core that are harder to trace from TypeScript.

## Rejected alternatives

- **Two copies with shared test cases:** catches drift, but every change is still made twice.
- **One TypeScript core:** the desktop app would again need a JavaScript engine beside its web view, which ADR-016 removed.
- **A native program the extension starts:** needs a build for every platform and a process to manage.
- **A core that runs Git and opens files itself:** WebAssembly cannot start processes, so the products would need different code exactly where it should be the same.
