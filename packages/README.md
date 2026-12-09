# Shared packages

Host-independent product code shared with the `an-dr: Commits` VS Code
extension, which consumes this repository as a submodule and resolves these
exact paths.

A file belongs here when it must run unchanged under both the VS Code extension
host and the standalone app. Anything that knows about bones, WebAssembly, the
native modules, or the desktop window belongs under `apps/` instead.

The shared code is split into layers, each depending only on those above it
([ADR-015](../docs/adr/ADR-015-split-the-shared-core-into-layered-packages.md)):

| Package              | Holds                                                            |
| -------------------- | ---------------------------------------------------------------- |
| `core-protocol`      | Message types, models, host ports, localized-string contract     |
| `core-backend`       | Git queries and actions through simple-git, Git output parsers   |
| `core-ui-widgets`    | Reusable webview widgets: selector, panels, graph, commit rows   |
| `core-ui-graph-view` | The full graph view, composed from the widgets                   |
| `webview-shell`      | The page skeleton, localization and stylesheets                  |

The whole repository is MIT-licensed, so this directory is no longer a license
boundary — it is a host-independence boundary, and that is the only rule that
decides what belongs in it. These packages still carry their own `LICENSE` and
`NOTICE.md`, because they are imported snapshots with upstream attribution to
preserve: change them upstream and re-import, rather than editing them to suit a
host. Their directory names are part of the extension's integration contract, so
renaming or moving one breaks that repository.
