# Architecture

Commits is a desktop Git client built on the [bones](../vendor/bones/README.md) engine. Its interface is the shared Git Graph webview from `packages/` rendered in a bones web panel; its standalone backend is a single native Rust bones module (`CommitsModule`) that runs Git, file watching, and repository operations on worker threads ([ADR-016](adr/ADR-016-replace-wasm-component-with-native-bones-module.md)). The VS Code extension consumes the same `packages/*` workspace packages (`core-protocol`, `core-backend`, `core-ui-widgets`, `core-ui-graph-view`, `webview-shell`).

## Layers

```mermaid
flowchart TB
  subgraph page["Web panel (TypeScript bundle)"]
    graphView["Shared graph view<br/>packages/core-ui-*, packages/webview-shell"]
    integration["Standalone controls<br/>apps/commits/web"]
  end
  subgraph host["Native host (Rust)"]
    module["CommitsModule & CommitsCore<br/>apps/commits/host/src/backend"]
    crates["Native crates<br/>commits-git, commits-watcher, commits-os"]
    module --> crates
  end
  subgraph engine["bones kernel"]
    services["web panels, instance, install, desktop,<br/>devtools, watch, launch, os"]
  end
  integration <-->|"JSON page messages"| module
  module --> services
```

Dependencies point inward. The web panel exchanges JSON messages with `CommitsModule` over bones' `web` module. Slow work — Git queries, Git mutations, repository scans, health checks, submodule discovery, GitHub device-flow auth, and external tools — runs on background Rust threads and delivers results back to `CommitsCore` over an `mpsc` channel drained on each engine tick.

## Boundaries

| Concern | Lives in | Reason |
| --- | --- | --- |
| Running `git` | `crates/git` (`GitRunner`) | Bounded concurrency, timeouts, console suppression, and askpass env |
| Graph queries, Git mutations, health, settings, state | `apps/commits/host/src/backend` | Native Rust product core running off the UI thread |
| Watching repository files | `crates/watcher` (`RepoWatcher`) | Coalesced recursive watch with ignored-directory and lock filtering |
| Clipboard, URLs, file pickers, HTTPS | bones `os` module | Generic desktop surface ([ADR-012](adr/ADR-012-generic-capabilities-belong-upstream.md)) |
| Repository-scoped reads, scans, external tools, askpass | `crates/os` (`commits-os`) | Only meaningful inside a repository |
| Updates, desktop registration, single instance, control channel | bones services, configured by the host | Generic, so owned upstream |
| Graph, table, diffs, dialogs | shared webview (`packages/core-ui-*`, `packages/webview-shell`) | Reused by both standalone Commits and the VS Code extension |
| Titlebar, settings editor, health button, sources, session themes | `apps/commits/web` | Standalone-only; extends the shared view through a declared markup contract |

`vendor/bones` is read-only upstream ([ADR-003](adr/ADR-003-treat-vendored-bones-as-read-only-upstream.md)); anything Commits needs there is contributed upstream and reaches this repository through the submodule pin.

## Repository layout

```text
apps/commits/
  host/            Rust desktop app: bones composition root + native CommitsModule backend
  web/             TypeScript page around the shared web view
  scripts/         page, icon, and compatibility build scripts
crates/            native git, watcher, and repo-os crates
packages/          code shared with VSCode Commits
vendor/bones/      upstream engine submodule, read-only
docs/              human documentation; docs/adr/ holds decisions
```
