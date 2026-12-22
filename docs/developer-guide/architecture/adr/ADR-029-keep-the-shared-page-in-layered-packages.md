# ADR-029: Keep the shared page in layered packages

Supersedes [ADR-015](archived/ADR-015-split-the-shared-core-into-layered-packages.md).

## Problem

ADR-015 split the shared TypeScript into four packages. One of them, `core-backend`, held the Git queries and actions. [ADR-028](ADR-028-keep-the-git-logic-in-one-rust-core.md) moved that logic into the Rust core, so only the extension used what was left of the package: its connection to the core, its way of running Git, and small helpers.

## Decision

The TypeScript that both products share is a set of packages, each depending only on those above it:

| Package              | Holds                                                                                                 |
| -------------------- | ----------------------------------------------------------------------------------------------------- |
| `core-protocol`      | Message types, repository and Git models, the list of settings, and the cases that test both products |
| `core-review`        | The rules of reviews                                                                                  |
| `core-ui-widgets`    | Reusable widgets of the page, including the repository options and the commit rows                    |
| `core-ui-graph-view` | The full graph view, composed from the widgets                                                        |

- `webview-shell`, the frame both products put the page in, depends only on `core-protocol`.
- A package is used through what its `package.json` exports, and `npm run check:boundaries` checks the layers.
- Logic behind the page belongs in `crates/core`, never in a package.
- Code that only one product uses lives in that product. The extension's own way of running Git and reading files is in `apps/vscode/src`.
- A surface of one product, such as the sidebar in VS Code, lives in that product and is built from the widgets.

## Rationale

- A surface can use the widgets without taking the whole graph view.
- A package under `packages/` is one that both products use, so its place says who a change affects.

## Rejected alternatives

- **Keep `core-backend` for the extension's code:** no move, but a shared package with one user invites Git logic back into TypeScript.
- **Merge the packages into one:** fewer names, but a surface that needs only the widgets would take the graph view with it.
