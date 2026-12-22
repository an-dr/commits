# Testing

Which tests exist, where a new one goes, and how to see a change in the running product.

## Where a test goes

| What changed                          | Test it in                                            | Run                                 |
| ------------------------------------- | ----------------------------------------------------- | ----------------------------------- |
| Shared logic without a page           | `<file>.test.ts` beside the file in `packages/`       | `npm test`                          |
| The shared page, needing a DOM        | `apps/vscode/tests/webview` (jsdom)                   | `npm test` in `apps/vscode`         |
| The desktop app's part of the page    | `apps/commits/web/src`                                | `npm test`                          |
| Git queries and actions in TypeScript | `apps/vscode/tests/backend`, with a real repository   | `npm test` in `apps/vscode`         |
| The extension host                    | `apps/vscode/tests/extension`, with a mocked `vscode` | `npm test` in `apps/vscode`         |
| The extension inside VS Code          | `apps/vscode/tests-ext`                               | `npm run test:ext` in `apps/vscode` |
| The native host and the crates        | `mod tests` in the same Rust file, or `tests.rs`      | `cargo xtask test -p <crate>`       |

- The root `npm test` leaves out `apps/vscode`, and `apps/vscode` has tests of the shared packages. A change in `packages/` needs both.
- `apps/vscode/tests/core` runs the TypeScript backend with no `vscode` module, which proves that it does not depend on VS Code.
- Git tests create a repository in the temporary folder: `makeRepo` in `apps/vscode/tests/backend/helpers.ts`, `tempfile` in Rust.
- A change to a Git query or action exists in both backends, so it needs a test in each. No test compares the two; the [roadmap](../roadmap.md) plans one.

One file or test at a time:

```sh
npx vitest run packages/core-ui-widgets/src/wordDiff.test.ts
cargo xtask test -p commits-app parses_
```

In `apps/vscode`, `npx vitest run --project webview graph` runs the matching files of one group.

## Seeing a change in the app

- **Desktop app**: `npm run dist:web` after a page change or `npm run dist:host` after a Rust change, then start `dist/app/commits`. An installed Commits that is running takes over the launch, so close it first.
- **Extension**: `npm run compile` in `apps/vscode`, then start VS Code with `code --extensionDevelopmentPath=<path to apps/vscode>`. `cargo xtask install-vscode` installs a packaged build instead.

The [control channel](control-channel.md) shows the messages and logs of a running desktop app. Before a pull request, run the checks in [CONTRIBUTING.md](../../../CONTRIBUTING.md#check-your-change).
