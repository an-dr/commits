# ADR-030: Consume bones v7 packages and portable AI setup

Supersedes [ADR-003](archived/ADR-003-treat-vendored-bones-as-read-only-upstream.md).

## Problem

Keeping `bones` as a vendored git submodule tied every checkout and CI job to recursive submodule fetches, required workspace excludes in `Cargo.toml`, and still left the VS Code extension shipping per-platform `bones-ai` CLI executables for Windows x64, Windows ARM64, and Linux x64 only. With `bones` 7, the standalone `bones-ai` executable is removed in favor of `bones-engine-lib-ai` and the portable WebAssembly package `@bones-engine/lib-ai`, and the engine crates are published independently on crates.io and npm.

## Decision

- Replace the `vendor/bones` git submodule with published crates.io and npm dependencies on `bones` 7 using compatible ranges (`bones-engine 7.0.0`, `bones-engine-messages 4.0.0`, `bones-engine-lib-deployment 1.0.0`, `bones-engine-lib-ai 1.0.0`, and `@bones-engine/lib-ai ^1.0.0`).
- Keep the upstream-first boundary: Commits does not fork or patch `bones` locally. Capabilities that do not need a repository continue to land in `bones` first ([ADR-012](ADR-012-generic-capabilities-belong-upstream.md)), then enter Commits through a package version bump.
- Replace the per-platform `bones-ai` CLI executables in `apps/vscode` with `@bones-engine/lib-ai`, raising `engines.vscode` to `^1.100.0` (Node 22+) to match its declared runtime. Keep `crates/core/src/agent_instructions.rs` for the repository `AGENTS.md` status-pill inspection and edits inside `commits_core.wasm`.
- Split `commits-launcher` into its own Cargo package (`apps/commits/launcher`) linking only `bones-engine-lib-deployment` with default features, keeping archive and network dependencies out of the permanent entry-point binary.

## Rationale

- Removing the submodule removes recursive checkout overhead and Cargo workspace exclude workarounds while keeping upgrades as standard manifest bumps.
- `@bones-engine/lib-ai` runs the same AI setup implementation as the desktop app inside WebAssembly, removing the three-platform `ai-command` CI matrix, keeping native executables out of the `.vsix`, and enabling AI setup on macOS and Linux ARM64 alongside Windows and Linux x64.
- Splitting `commits-launcher` matches `bones` 7's packaging contract so Cargo feature unification never pulls `bones-engine` or HTTPS dependencies into the launcher.

## Rejected alternatives

- **Keep `vendor/bones` for Rust and `@bones-engine/lib-ai` from npm:** still carries a large submodule and workspace excludes with no runtime benefit.
- **Consume `@bones-engine/lib-ai` from a submodule path:** requires `wasm32-wasip2` and `jco` builds inside Commits CI instead of reusing the published artifact.
- **Retire `crates/core/src/agent_instructions.rs` now:** out of scope for this transition; keeping it leaves status-pill polling inside `commits_core.wasm` without extra host calls.
- **Keep `engines.vscode` at `^1.98.0`:** contradicts `@bones-engine/lib-ai`'s declared Node 22+ requirement.
