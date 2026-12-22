# ADR-016: Replace the WebAssembly component with a native bones module

## Problem

[ADR-001](archived/ADR-001-use-componentized-typescript-for-bounded-orchestration.md) ran the standalone app's product logic in a TypeScript WebAssembly component (`commits.wasm` via StarlingMonkey) so the desktop app could share backend logic with the VS Code extension. In practice, after [ADR-015](archived/ADR-015-split-the-shared-core-into-layered-packages.md) split `packages/core`, the standalone app never imported `packages/core-backend` (it ran Git through native `crates/git`); its only runtime import from `packages/` was a single 232-line parser file (`gitOutputParsers.ts`), while the shared webview UI (`core-ui-widgets`, `core-ui-graph-view`, `webview-shell`) ran in the browser panel rather than in WebAssembly.

Meanwhile, the WebAssembly component caused four of the five open bugs in [techdebt.md](../../techdebt.md) (slow startup requiring a 30s load budget and splash screen, UI thread freezes requiring a 20s call budget, a local TCP page server workaround, and broken hot reload on web panels) and required a ~12 MB embedded JS runtime, Wizer/componentize-js build tooling, and a cross-language `ipc/` binary wire contract between host and guest.

## Decision

Replace `apps/commits/bones-adapter` and `ipc/` with a single native Rust bones module (`CommitsModule` in `apps/commits/host/src/backend/`) that owns the `"main"` web panel, dispatches Git, watcher, repository-OS, and health work onto Rust worker threads, and exchanges JSON directly with the shared webview over bones' `web` module.

Remove the `bones-kernel` `wasm` feature, the `components/` payload directory, the local TCP page server, the splash screen module, and the `componentize-js`/Wizer build toolchain. Serve `page.html` directly from beside the executable through `PanelSource::Html`.

## Rationale

- **Shared UI is unaffected:** The VS Code extension (`an-dr-com-mit-s`) consumes only `packages/*` and has zero dependency on `apps/commits/` or WebAssembly.
- **Responsive UI and instant startup:** Worker threads keep Git queries and mutations off the window-owning thread without call-budget ceilings, and eliminating the ~12 MB JS-in-WASM runtime removes startup stalls and the splash/TCP workarounds.
- **Consistency across the suite:** Matches `dev-panel`'s native bones module architecture (one native module owning the web panel and speaking to bones `web`, `os`, `install`, and `instance`).

## Consequences

- `apps/commits/host/src/backend/` owns the standalone app's Rust implementation of the `packages/core-protocol` JSON messages and mirrors `gitOutputParsers.ts`.
- Protocol changes in `packages/core-protocol` are no longer checked across the standalone backend by `tsc`; Rust unit tests guard the JSON contract.
- `packages/core-backend` remains in `packages/` for the VS Code extension.
