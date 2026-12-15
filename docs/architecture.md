# Architecture

Commits is a desktop Git client built on the [bones](../vendor/bones/README.md) engine. Its interface is the shared Git Graph webview from `packages/` rendered in a bones web panel; its standalone backend is a single native Rust bones module (`CommitsModule`) that runs Git, file watching, and repository operations on worker threads ([ADR-016](adr/ADR-016-replace-wasm-component-with-native-bones-module.md)). The VS Code extension in `apps/vscode` is the second product built from the same `packages/*` (`core-protocol`, `core-backend`, `core-ui-widgets`, `core-ui-graph-view`, `webview-shell`); it runs the TypeScript backend in `core-backend` inside VS Code's extension host ([ADR-017](adr/ADR-017-keep-the-vs-code-extension-in-this-repository.md)).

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

| Concern                                                           | Lives in                                                        | Reason                                                                                   |
| ----------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Running `git`                                                     | `crates/git` (`GitRunner`)                                      | Bounded concurrency, timeouts, console suppression, and askpass env                      |
| Graph queries, Git mutations, health, settings, state             | `apps/commits/host/src/backend`                                 | Native Rust product core running off the UI thread                                       |
| Watching repository files                                         | `crates/watcher` (`RepoWatcher`)                                | Coalesced recursive watch with ignored-directory and lock filtering                      |
| Clipboard, URLs, file pickers, HTTPS                              | bones `os` module                                               | Generic desktop surface ([ADR-012](adr/ADR-012-generic-capabilities-belong-upstream.md)) |
| Repository-scoped reads, scans, external tools, askpass           | `crates/os` (`commits-os`)                                      | Only meaningful inside a repository                                                      |
| Updates, desktop registration, single instance, control channel   | bones services, configured by the host                          | Generic, so owned upstream                                                               |
| Graph, table, diffs, dialogs                                      | shared webview (`packages/core-ui-*`, `packages/webview-shell`) | Reused by both standalone Commits and the VS Code extension                              |
| Titlebar, settings editor, health button, sources, session themes | `apps/commits/web`                                              | Standalone-only; extends the shared view through a declared markup contract              |

`vendor/bones` is read-only upstream ([ADR-003](adr/ADR-003-treat-vendored-bones-as-read-only-upstream.md)); anything Commits needs there is contributed upstream and reaches this repository through the submodule pin.

## Reviews

Code reviews are built into both hosts; [the review use cases](use-cases/reviews.md) describe what they do. A review is a snapshot of the changes between two fixed commits, and a follow-up review carries open comments to a moved branch ([ADR-018](adr/ADR-018-reviews-are-snapshots-with-follow-ups.md)).

All review behaviour runs in the page ([ADR-019](adr/ADR-019-run-review-logic-in-the-page.md)):

| Part                       | Responsibility                                                                                   | Lives in                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| Review model               | What a review is and its versioned file format                                                   | `packages/core-protocol`                                  |
| Review logic               | Placing comments on lines, sorting comments for a follow-up, range membership, export; no I/O    | `packages/core-review`                                    |
| Review view                | Review view, Reviews list, review dialogs                                                        | `packages/core-ui-widgets`, `packages/core-ui-graph-view` |
| Graph marks                | Review chips and range highlight                                                                 | `packages/core-ui-graph-view`                             |
| File diff                  | One file's diff with expandable folds and the review's line picker and comment threads           | `packages/core-ui-widgets` (`diffView.ts`)                |
| Review store and Git reads | Review files under `.tmp-code-review/reviews/`; tree at a commit, commits in a range, merge base | `apps/commits/host` and `packages/core-backend`           |

Reviews only read the repository. Each change is saved at once by replacing the review's file atomically, and a review file with an unknown format version is shown read-only. Both apps show the Review view in place of the graph, with Back returning to it: the desktop app in its one window, the VS Code extension in its one Commits tab. The extension rebuilds that tab's page each time the tab is shown, except while a review is open. While the setting is on, the main window's file diff uses the same shared diff, without the review layer.

## Repository layout

```text
apps/commits/
  host/            Rust desktop app: bones composition root + native CommitsModule backend
  web/             TypeScript page around the shared web view
  scripts/         page, icon, and compatibility build scripts
apps/vscode/       VS Code extension, a self-contained npm project
crates/            native git, watcher, and repo-os crates (Rust)
packages/          TypeScript shared by the desktop app and the extension
xtask/             build automation for both products
vendor/bones/      upstream engine submodule, read-only
docs/              human documentation; docs/adr/ holds decisions
```

Rust libraries live in `crates/` and TypeScript libraries in `packages/`; each app is laid out the way its own language expects. [CONTRIBUTING.md](../CONTRIBUTING.md#understand-the-repository) lists each folder with its language and build tool.
