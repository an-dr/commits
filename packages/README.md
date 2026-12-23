# Shared packages

Host-independent product code shared by the two products in `apps/`: the
desktop app in `apps/commits` and the VS Code extension in `apps/vscode`, which
takes these packages by path.

A file belongs here when it must run unchanged under both the VS Code extension
host and the standalone app. Anything that knows about bones, WebAssembly, the
native modules, or the desktop window belongs under `apps/` instead.

The shared code is split into layers, each depending only on those above it
([ADR-029](../docs/developer-guide/architecture/adr/ADR-029-keep-the-shared-page-in-layered-packages.md)):

| Package              | Holds                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `core-protocol`      | Message types, models, host ports, localized-string contract, the list of settings, and the shared test cases |
| `core-review`        | Review logic: editing, comment placement, follow-ups, export                                                  |
| `core-ui-widgets`    | Reusable webview widgets: selector, panels, graph, commit rows                                                |
| `core-ui-graph-view` | The full graph view, composed from the widgets                                                                |
| `webview-shell`      | The page skeleton, localization and stylesheets                                                               |

A package's public interface is the list of modules in its `package.json` `exports`; other packages and the apps import only those. `npm run check` runs [`scripts/check-boundaries.mjs`](../scripts/check-boundaries.mjs), which holds the allowed layers and fails on an import that skips them, names an unexported module, or reaches into another package by a relative path.

The widgets read nothing from the page's globals. A page entry installs what they need before it builds the view: the host transport with `setWebviewHost` (`utils/host`), the localized strings with `setLocalizedStrings` (`strings`), and the widget settings with `configureWidgets` (`widgetSettings`). Only the graph view reads the host's `viewState` global, and the boundary check holds it to that.

The whole repository is MIT-licensed, so this directory is not a license
boundary; it is a host-independence boundary, and that is the only rule that
decides what belongs in it. The packages carry their own `LICENSE` and
`NOTICE.md` to keep their upstream attribution. They are edited here: a change
is checked against both products in the same pull request
([ADR-017](../docs/developer-guide/architecture/adr/ADR-017-keep-the-vs-code-extension-in-this-repository.md)).

## Origin

The packages began as an import of `packages/core` and `packages/webview-shell` from the `an-dr-com-mit-s` repository at commit `69271fe1462d5532f0a56b2872770121f6a4dbfd`, the MIT-licensed part of that repository, itself derived from `asispts/neo-git-graph` ([THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)). This repository is now their only upstream. Older documents and ADRs call this code "MIT" to set it apart from the GPL part of the repository it came from; the whole repository is MIT ([ADR-011](../docs/developer-guide/architecture/adr/ADR-011-relicense-the-repository-to-mit.md)), so the label marks no boundary here.

`webview-shell/assets/tabler-icons.json` maps the Tabler icon classes the page uses to their codepoints; each host builds its own icon-font stylesheet from it.
