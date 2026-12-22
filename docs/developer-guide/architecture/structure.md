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

Two products are built from this repository ([ADR-017](adr/ADR-017-keep-the-vs-code-extension-in-this-repository.md)). Both show the same page and run Git themselves; they share no running process.

```mermaid
flowchart TB
  dpage["Desktop page"] <-->|"JSON messages"| host["Native host<br/>Rust, bones"]
  vpage["VS Code webview"] <-->|"JSON messages"| exthost["Extension host<br/>TypeScript, Node.js"]
  host --> git["git"]
  exthost --> git
```

| Container      | Runs in                                                      | Technology                                                                                                                              |
| -------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Page           | A web panel of the desktop app, or a webview of VS Code      | TypeScript bundle from `packages/`                                                                                                      |
| Native host    | The desktop process                                          | Rust on the [bones](../../../vendor/bones/README.md) engine ([ADR-016](adr/ADR-016-replace-wasm-component-with-native-bones-module.md)) |
| Launcher       | A short-lived process that starts the newest installed build | Rust                                                                                                                                    |
| Extension host | VS Code's extension process                                  | TypeScript with simple-git                                                                                                              |

The Git logic behind the page is written twice: in Rust for the native host and in TypeScript for the extension host. A change to one needs the same change in the other.

## Components of the page

The page is built from layered packages, each importing only from the ones before it ([ADR-015](adr/ADR-015-split-the-shared-core-into-layered-packages.md)): `core-protocol`, `core-review`, `core-ui-widgets`, `core-ui-graph-view`, and `webview-shell` for the page skeleton. [packages/README.md](../../../packages/README.md) says what each holds, and `npm run check` enforces the layers.

The desktop app adds `apps/commits/web` around the shared page: the title bar, settings editor, repository selector, health states, and session themes. The title bar holds only what the extension does not have ([ADR-020](adr/ADR-020-keep-the-title-bar-for-what-only-the-desktop-app-has.md)).

## Components of the native host

```mermaid
flowchart TB
  module["CommitsModule"] --> core["CommitsCore"]
  core --> history["GitGraphBackend<br/>queries, cache"]
  core --> actions["Git actions"]
  core --> watcher["RepoWatcher"]
  history --> runner["GitRunner"]
  actions --> runner
```

| Component         | Responsibility                                                                                      | Lives in                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CommitsModule`   | Connects the core to the engine: page messages in and out, requests to engine services              | `apps/commits/host/src/backend/module.rs`                              |
| `CommitsCore`     | Holds the state of the open repository, routes page messages, starts background work                | `apps/commits/host/src/backend/core.rs`                                |
| `GitGraphBackend` | Git queries and the history cache                                                                   | `apps/commits/host/src/backend/graph_backend.rs`                       |
| Git actions       | Everything that changes a repository                                                                | `apps/commits/host/src/backend/working_tree_actions.rs`                |
| `GitRunner`       | Runs `git` with a limit on parallel processes, time limits, no console window, and password prompts | `crates/git`                                                           |
| `RepoWatcher`     | Reports changed files, leaving out build folders and Git's lock files                               | `crates/watcher`                                                       |
| Repository OS     | File reads inside a repository, repository scans, external tools, the password prompt helper        | `crates/os`                                                            |
| Engine services   | Web panels, clipboard, URLs, HTTPS, updates, desktop registration, single instance, AI setup        | bones ([ADR-012](adr/ADR-012-generic-capabilities-belong-upstream.md)) |

## Components of the extension host

| Component          | Responsibility                                                                                                                                         | Lives in                                                     |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------ |
| Graph surface      | One page in a tab or the sidebar, with its own Git client and file watcher                                                                             | `apps/vscode/src/extension/graphSurface.ts`                  |
| Sidebar            | Its own page for staging and committing, built from the shared widgets ([ADR-023](adr/ADR-023-build-the-extension-sidebar-from-the-shared-widgets.md)) | `apps/vscode/src/sidebar`, `apps/vscode/src/webview/sidebar` |
| Message handlers   | Route each page message to a query or an action                                                                                                        | `apps/vscode/src/extension/messageHandler.ts`                |
| Queries, actions   | Git arguments and parsing, without any VS Code import                                                                                                  | `packages/core-backend`                                      |
| Git status monitor | The selected repository and its status, for the status bar and every surface                                                                           | `apps/vscode/src/gitStatusMonitor.ts`                        |
| Host adapters      | VS Code settings, storage, and file watching behind the ports of `core-protocol`                                                                       | `apps/vscode/src/host`                                       |

## Source tree

```text
apps/commits/host/     native host and launcher (Rust)
apps/commits/web/      the desktop app's part of the page (TypeScript)
apps/commits/scripts/  page, icon, and compatibility build scripts
apps/vscode/           VS Code extension, a self-contained npm project
crates/                native git, watcher, and repository OS crates (Rust)
packages/              TypeScript shared by both products
xtask/                 build automation for both products
assets/agent-plugins/  skills for AI agents, as Agent Plugins packages
vendor/                bones and transparent-agent, read-only submodules
ci/                    the build image
docs/                  user guide and developer guide
```

[CONTRIBUTING.md](../../../CONTRIBUTING.md#understand-the-repository) lists each folder with its language and build tool.
