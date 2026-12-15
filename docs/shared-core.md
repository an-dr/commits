# Shared core

`packages/` holds the code both products run unchanged: the desktop app in `apps/commits` and the VS Code extension in `apps/vscode`. [packages/README.md](../packages/README.md) lists the packages, the layers they form, and the public interface of each; `npm run check` enforces both.

## Origin

The packages began as an import of `packages/core` and `packages/webview-shell` from the `an-dr-com-mit-s` repository at commit `69271fe1462d5532f0a56b2872770121f6a4dbfd`, the MIT-licensed part of that repository, itself derived from `asispts/neo-git-graph` ([THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)). Each package keeps that import's `LICENSE` and `NOTICE.md`.

The VS Code extension lives in this repository ([ADR-017](adr/ADR-017-keep-the-vs-code-extension-in-this-repository.md)), so this repository is the packages' only upstream: they are changed here, checked against both products in the same pull request, and their Git history records every change since the import. The imported `packages/core` was split into the `core-*` packages by [ADR-015](adr/ADR-015-split-the-shared-core-into-layered-packages.md).

Older documents and ADRs call this code "MIT" to set it apart from the GPL part of the repository it came from. The whole repository is MIT ([ADR-011](adr/ADR-011-relicense-the-repository-to-mit.md)), so the label marks no boundary here.

## Host differences

- The desktop app runs Git through its native host and never imports `core-backend`; the VS Code extension answers every webview message through `core-backend` and simple-git.
- Settings belong to the host: the desktop page saves its settings document, the extension writes VS Code configuration, and the shared view asks either through protocol messages such as `setColumnVisibility`.
- `packages/webview-shell/assets/tabler-icons.json` maps the Tabler icon classes the webview uses to their codepoints; each host builds its own icon-font stylesheet from it.
