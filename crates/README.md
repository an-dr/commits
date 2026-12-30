# Rust libraries

The Git logic both products share, and native modules the desktop app needs and the engine does not provide.

## `core`: the shared logic

`crates/core` holds what the desktop app and the VS Code extension must do the same way ([ADR-028](../docs/developer-guide/architecture/adr/ADR-028-keep-the-git-logic-in-one-rust-core.md)). It is compiled for WebAssembly too, so it touches nothing itself: no process, file, thread, clock, or network, and no dependency that needs one. The logic moves here in the steps of the [roadmap](../docs/developer-guide/roadmap.md).

`crates/core-wasm` wraps it for the extension: `call` answers at once, and `start` and `resume` run an operation that needs Git or a file. All three exchange JSON. `cargo xtask dist --part core` compiles it to `dist/core/commits_core.wasm`, and `apps/vscode/src/core/core.ts` loads that file. A new action is a variant of `Action` in `crates/core/src/action.rs`, and a new query one of `Query` in `crates/core/src/query.rs`. Any other new operation is a variant of `Operation` in `crates/core/src/operation.rs` and a function in `apps/vscode/src/core/coreHost.ts`.

## The native modules

The rule that decides what belongs here is the opposite of what it used to be. A crate that could serve another host unchanged does not belong here at all: it belongs in `bones`, where every host gets it. What is left in this directory is what only a git client could want -- spawning `git`, classifying changes from Bones’ folder watcher, and the OS actions that need a repository to mean anything.

Anything genuinely generic is upstream. Clipboard, browser, file pickers and HTTPS fetch are the engine's `os` module; self-update and desktop registration are `bones-engine-lib-deployment`; the wire codec is `bones-engine-messages`. When something here turns out to be reusable, the move is a contribution to bones and a package bump, never a copy ([ADR-030](../docs/developer-guide/architecture/adr/ADR-030-consume-bones-v7-packages-and-portable-ai.md)).

Code that only makes sense for the standalone client -- its window, layout or lifecycle -- belongs in `apps/commits/host` instead.

Processes spawned here run without a console, because the host is a windowed application with none to inherit and Windows would otherwise give every child its own window.

Native work stays deliberately mechanical here. Decisions about what to request and how to interpret results live in `crates/core` or `apps/commits/host`, not in these crates.
