# ADR-017: Keep the VS Code extension in this repository

## Problem

The VS Code extension lived in the `vscode-extensions` pack and took `packages/*` from this repository through a pinned submodule. Since [ADR-016](ADR-016-replace-wasm-component-with-native-bones-module.md), `packages/core-backend` is used only by the extension, so a change to the shared packages here was built and tested by nothing that uses it, and the extension drifted behind whichever commit its submodule pinned. The two settings catalogs drifted apart in the same way.

## Decision

The extension lives in `apps/vscode`, beside the desktop app in `apps/commits`, and is published as `an-dr.commits`.

- `apps/vscode` is a self-contained npm project with its own `package.json`, lock file, and lint and format configuration. It takes the shared packages by path (`file:../../packages/<name>`) and is not part of the root npm workspace.
- Top-level folders tell the language: `crates/` holds Rust libraries, `packages/` TypeScript libraries, and each app in `apps/` is laid out the way its own language expects.
- `cargo xtask` is the entry point for building, testing, packaging, and installing both products; npm, esbuild, and vsce do the extension's work underneath.
- The products are versioned and tagged separately: `v<version>` for the desktop app, `vscode-v<version>` for the extension. Each tag series publishes only its own product.

## Rationale

- **One change, one pull request:** a change to `packages/*` is type-checked and tested against both users of the packages before it merges, and a fix that touches the app and the extension lands as one change.
- **Normal for its kind:** `rust-lang/rust-analyzer` keeps its extension as a self-contained npm project in `editors/code/` inside a Rust repository, and `tauri-apps/tauri` and `oxc-project/oxc` split `crates/` from `packages/` at the root. Extensions that live in their own repository, such as `astral-sh/ruff-vscode` and `biomejs/biome-vscode`, are thin clients that share no source with the main repository; this extension shares most of its code.
- **Obvious to a newcomer:** opening `apps/vscode` shows an ordinary VS Code extension that builds with `npm ci` alone.

## Rejected alternatives

- **Keep the extension in `vscode-extensions` with a submodule:** this is the drift described above.
- **Move the extension and `packages/*` to a TypeScript-only repository:** `packages/*` is also half of the desktop app, which would then take its own front end from another repository and drift the same way.
- **One root npm workspace for the app and the extension:** one lock file and one install, but the extension's tooling and dependencies would be mixed into the root's, and `apps/vscode` would no longer build on its own.
