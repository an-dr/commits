# ADR-015: Split the shared core into layered packages

Superseded by [ADR-029](../ADR-029-keep-the-shared-page-in-layered-packages.md).

## Problem

`packages/core` held the protocol, the Git backend, every webview widget and the full graph view in one package. A host that wanted part of the interface, such as a VS Code sidebar built from the same repository selector, branch panel, commit rows and changes panel, could not take those parts without the whole view, because the selector's options and the commit table were private to the view's 3300-line `main.ts`. Putting a sidebar layout into that view would have put VS Code-specific code into the shared package.

## Decision

`packages/core` is replaced by four packages, each depending only on those above it:

| Package              | Holds                                                                                          |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `core-protocol`      | Message types, repository and Git models, host port interfaces, the localized-string contract  |
| `core-backend`       | Git queries and actions through simple-git, and the Git output parsers                         |
| `core-ui-widgets`    | Reusable webview widgets and their utilities, including the repository options and commit rows |
| `core-ui-graph-view` | The full graph view, composed from the widgets                                                 |

Each is imported as `@an-dr/commits-core-<name>/<path>`. The repository options (`repoOptions.ts`) and the commit rows (`commitRows.ts`) moved out of the view into the widgets, and the view uses them, so a host composing its own surface shares their code rather than copying it. A host-specific surface, such as the VS Code sidebar, lives in that host and builds on the widgets.

## Rationale

The layers match how the hosts use the code: the standalone app never imports the backend, the VS Code extension imports all of it, and a new surface needs widgets without the view. Pulling the two widgets out of the view is what makes them reusable; the move changes no behavior.

## Rejected alternatives

- A sidebar layout mode in the graph view: one implementation, but it puts a VS Code surface into the shared view and grows `main.ts` further.
- Reimplementing the widgets in the extension: no change here, but the copies drift from the view, which is the problem `docs/shared-core.md` already records.
- Keeping `@an-dr/commits-core` as a re-export: a gentler move, but two names for every module, and both consumers are updated in the same change.
