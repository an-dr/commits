# Structure

The parts of Commits and the boundaries between them, from the outside in. What happens between the parts over time is in [Runtime](runtime.md).

## Context

```mermaid
flowchart TB
  dev(["Developer"]) --> commits["Commits"]
  caller["Calling programs"] -->|"starts"| commits
  commits --> git["Git and the repository"]
  commits --> ai["AI coding tools"]
  commits --> web["GitHub, Gravatar"]
```

- **Developer**: browses history, changes the repository, and reviews code.
- **Calling programs**: start the desktop app or give it files through [stable contracts](../../user-guide/index.md#reference).
- **Git**: the installed `git` command does all Git work. Commits has no Git implementation of its own.
- **AI coding tools**: receive the skills Commits installs, and write the progress it shows.
- **GitHub and Gravatar**: releases, sign-in for remotes, and author pictures.

## Containers

Two products are built from this repository ([ADR-017](adr/ADR-017-keep-the-vs-code-extension-in-this-repository.md)). Both show the same page and run Git themselves. They share source code, never a running process.

```mermaid
flowchart TB
  page["Shared page<br/>packages/"]
  page <-->|"JSON messages"| host["Native host<br/>Rust, bones"]
  page <-->|"same messages"| exthost["Extension host<br/>TypeScript, Node.js"]
  host --> ai["bones-ai"]
  exthost --> ai
  host --> git["git"]
  exthost --> git
```

| Container      | Runs in                                                      | Technology                                                                                                                              |
| -------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Page           | A web panel of the desktop app, or a webview of VS Code      | TypeScript bundle from `packages/`                                                                                                      |
| Native host    | The desktop process                                          | Rust on the [bones](../../../vendor/bones/README.md) engine ([ADR-016](adr/ADR-016-replace-wasm-component-with-native-bones-module.md)) |
| Launcher       | A short-lived process that starts the newest installed build | Rust                                                                                                                                    |
| Extension host | VS Code's extension process                                  | TypeScript with simple-git, and the shared core as WebAssembly                                                                          |

### What the products share

| Part                                                                         | Shared     | How                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User interface                                                               | Yes        | One source in `packages/`; [Components of the page](#components-of-the-page) lists what each product adds                                                                                                               |
| Messages between page and host                                               | The format | Defined in `core-protocol`. TypeScript checks the page and the extension host; the native host builds the same JSON by hand                                                                                             |
| AI setup                                                                     | Yes        | `bones-ai` and the same skills. The desktop app links it, the extension runs it as a command                                                                                                                            |
| Reading Git's output, every Git action, and the list of working tree changes | Yes        | The Rust crate `crates/core`. The desktop app links it, the extension loads it as WebAssembly ([ADR-028](adr/ADR-028-keep-the-git-logic-in-one-rust-core.md))                                                           |
| Git queries                                                                  | **No**     | Written twice: in Rust for the native host, in TypeScript (`core-backend`) for the extension host. A change to one needs the same change in the other, until it moves to the core as the [roadmap](../roadmap.md) plans |
| Settings store, file watching, password prompts                              | No         | Each host has its own                                                                                                                                                                                                   |

## Components of the page

```mermaid
flowchart TB
  desktop["Desktop page"] --> view["core-ui-graph-view<br/>the whole graph view"]
  tab["Extension graph tab"] --> view
  sidebar["Extension sidebar"] --> widgets["core-ui-widgets<br/>single UI elements"]
  view --> widgets
  widgets --> review["core-review"]
  widgets --> protocol["core-protocol"]
```

The desktop page and the extension's graph tab show the same view. The sidebar is a smaller page put together from the same widgets.

| UI elements                                                                                                      | Desktop page | Graph tab               | Sidebar                 | Lives in               |
| ---------------------------------------------------------------------------------------------------------------- | ------------ | ----------------------- | ----------------------- | ---------------------- |
| Graph, commit rows, branch panel, find, details dock, diff panel                                                 | Yes          | Yes                     | —                       | `core-ui-widgets`      |
| Changes card, file tree, commit form, repository options, status pill, unfinished-operation banner               | Yes          | Yes                     | Yes                     | `core-ui-widgets`      |
| Dialogs, context menus, dropdowns                                                                                | Yes          | Yes                     | Yes                     | `core-ui-widgets`      |
| Main bar, graph and commit menus, keys, column chooser, review list                                              | Yes          | Yes                     | —                       | `core-ui-graph-view`   |
| Review view, agent progress view                                                                                 | Yes          | Yes                     | Opens them in the tab   | `core-ui-widgets`      |
| Title bar, app menu, settings editor, themes, Install window, repository chooser, health status, password prompt | Yes          | —                       | —                       | `apps/commits/web/src` |
| Status bar item, inline blame, settings, password prompt                                                         | —            | VS Code's own interface | VS Code's own interface | `apps/vscode/src`      |

The page is built from layered packages, each importing only from the ones before it ([ADR-015](adr/ADR-015-split-the-shared-core-into-layered-packages.md)): `core-protocol`, `core-review`, `core-ui-widgets`, `core-ui-graph-view`, and `webview-shell` for the page skeleton. [packages/README.md](../../../packages/README.md) says what each holds, and `npm run check` enforces the layers.

The desktop app adds `apps/commits/web` around the shared page: the title bar, settings editor, repository selector, health states, and session themes. The title bar holds only what the extension does not have ([ADR-020](adr/ADR-020-keep-the-title-bar-for-what-only-the-desktop-app-has.md)).

## Components of the native host

```mermaid
flowchart TB
  core["CommitsCore"] --> history["GitGraphBackend<br/>queries, cache"]
  core --> shared["Shared core<br/>reads, actions"]
  core --> watcher["RepoWatcher"]
  history --> runner["GitRunner"]
  history --> shared
  shared --> runner
  runner --> git["git"]
```

| Component         | Responsibility                                                                                                                                                    | Lives in                                                               |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CommitsModule`   | Connects the core to the engine: page messages in and out, requests to engine services                                                                            | `apps/commits/host/src/backend/module.rs`                              |
| `CommitsCore`     | Holds the state of the open repository, routes page messages, starts background work                                                                              | `apps/commits/host/src/backend/core.rs`                                |
| `GitGraphBackend` | Git queries and the history cache                                                                                                                                 | `apps/commits/host/src/backend/graph_backend.rs`                       |
| Git actions       | Hands a message that changes a repository to the shared core                                                                                                      | `apps/commits/host/src/backend/working_tree_actions.rs`                |
| Shared core       | Git logic of both products: reads Git's output, runs every action, lists the working tree changes ([ADR-028](adr/ADR-028-keep-the-git-logic-in-one-rust-core.md)) | `crates/core`; `core_host.rs` beside `core.rs` does what it asks for   |
| `GitRunner`       | Runs `git` with a limit on parallel processes, time limits, no console window, and password prompts                                                               | `crates/git`                                                           |
| `RepoWatcher`     | Reports changed files, leaving out build folders and Git's lock files                                                                                             | `crates/watcher`                                                       |
| Repository OS     | File reads inside a repository, repository scans, external tools, the password prompt helper                                                                      | `crates/os`                                                            |
| Engine services   | Web panels, clipboard, URLs, HTTPS, updates, desktop registration, single instance, AI setup                                                                      | bones ([ADR-012](adr/ADR-012-generic-capabilities-belong-upstream.md)) |

## Components of the extension host

```mermaid
flowchart TB
  tab["Graph tab"] --> surface["Graph surface<br/>one per view"]
  sidebar["Sidebar"] --> surface
  surface --> handlers["Message handlers"]
  surface --> monitor["Git status monitor<br/>shared"]
  handlers --> logic["Queries, actions<br/>core-backend, shared core"]
  logic --> git["git"]
```

Each view has its own surface, with its own message handlers. The status monitor and the repository manager are shared, so every view follows the same repository.

| Component          | Responsibility                                                                                                                                         | Lives in                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Graph surface      | One page in a tab or the sidebar, with its own Git client and file watcher                                                                             | `apps/vscode/src/extension/graphSurface.ts`                  |
| Sidebar            | Its own page for staging and committing, built from the shared widgets ([ADR-023](adr/ADR-023-build-the-extension-sidebar-from-the-shared-widgets.md)) | `apps/vscode/src/sidebar`, `apps/vscode/src/webview/sidebar` |
| Message handlers   | Route each page message to a query or an action                                                                                                        | `apps/vscode/src/extension/messageHandler.ts`                |
| Shared core        | Git logic of both products, compiled from Rust to `out/commits_core.wasm`                                                                              | `crates/core`, `crates/core-wasm`                            |
| `core-backend`     | Git queries that are not in the shared core yet, and `coreHost.ts`, which does what the core asks for; no VS Code import                               | `packages/core-backend`                                      |
| Git status monitor | The selected repository and its status, for the status bar and every surface                                                                           | `apps/vscode/src/gitStatusMonitor.ts`                        |
| Repository manager | The list of repositories every surface shows, with their submodules                                                                                    | `apps/vscode/src/repoManager.ts`                             |
| Host adapters      | VS Code settings, storage, and file watching behind the ports of `core-protocol`                                                                       | `apps/vscode/src/host`                                       |

## Source tree

```text
apps/commits/host/     native host and launcher (Rust)
apps/commits/web/      the desktop app's part of the page (TypeScript)
apps/commits/scripts/  page, icon, and compatibility build scripts
apps/vscode/           VS Code extension, a self-contained npm project
crates/                shared core, and native git, watcher, and repository OS crates (Rust)
packages/              TypeScript shared by both products
xtask/                 build automation for both products
assets/agent-plugins/  skills for AI agents, as Agent Plugins packages
vendor/                bones and transparent-agent, read-only submodules
ci/                    the build image
docs/                  user guide and developer guide
```

[CONTRIBUTING.md](../../../CONTRIBUTING.md#understand-the-repository) lists each folder with its language and build tool.
