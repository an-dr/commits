# Testing

Which tests exist, where a new one goes, and how to see a change in the running product.

## Where a test goes

| What changed                             | Test it in                                            | Run                                 |
| ---------------------------------------- | ----------------------------------------------------- | ----------------------------------- |
| Shared logic without a page              | `<file>.test.ts` beside the file in `packages/`       | `npm test`                          |
| The shared page, needing a DOM           | `apps/vscode/tests/webview` (jsdom)                   | `npm test` in `apps/vscode`         |
| The desktop app's part of the page       | `apps/commits/web/src`                                | `npm test`                          |
| Git queries and actions in the extension | `apps/vscode/tests/backend`, with a real repository   | `npm test` in `apps/vscode`         |
| The extension host                       | `apps/vscode/tests/extension`, with a mocked `vscode` | `npm test` in `apps/vscode`         |
| The extension inside VS Code             | `apps/vscode/tests-ext`                               | `npm run test:ext` in `apps/vscode` |
| An answer both products must give        | `packages/core-protocol/cases/git.json`               | both of the rows above and below    |
| The shared core                          | `mod tests` in the same file of `crates/core`         | `cargo xtask test -p commits-core`  |
| The native host and the crates           | `mod tests` in the same Rust file, or `tests.rs`      | `cargo xtask test -p <crate>`       |

- The root `npm test` leaves out `apps/vscode`, and `apps/vscode` has tests of the shared packages. A change in `packages/` needs both.
- `apps/vscode/tests/core` runs `src/core` and `src/git` of the extension with no `vscode` module, which proves that they do not depend on VS Code.
- Git tests create a repository in the temporary folder: `makeRepo` in `apps/vscode/tests/backend/helpers.ts`, `tempfile` in Rust.
- Every Git query and action is in the core and reaches it through both hosts, so a change to one needs a shared case, below.

## Shared cases

`packages/core-protocol/cases/git.json` holds page messages and the exact replies both products must give. Each case has a name, a `setup` that builds a repository, and an `exchange` of messages with their replies, answered in order.

- A setup step writes a file and the folders it is in (`write`, `text`), deletes one (`delete`), or runs Git (`git`, and `fails` when Git must end with an error). The repository starts empty on `main`, with a fixed author and date.
- `{repo}` stands for the repository's path, and any other name in braces, such as `{HEAD^1}`, for the hash of that revision. `{error}` as the `status` or `error` of a reply accepts any text, because Git's own words differ between versions.
- A step of the `exchange` with `git` and `prints` runs Git and compares what it prints, to show what the messages before it did.
- The desktop app runs the cases in `apps/commits/host/src/backend/shared_cases.rs`, the extension in `apps/vscode/tests/extension/sharedCases.test.ts`, through its own message handlers.

## Running one test

One file or test at a time:

```sh
npx vitest run packages/core-ui-widgets/src/wordDiff.test.ts
cargo xtask test -p commits-core parses_
```

In `apps/vscode`, `npx vitest run --project webview graph` runs the matching files of one group. Run `npm run core` there first after a change in `crates/core`; `npm test` does it by itself.

## Seeing a change in the app

- **Desktop app**: `npm run dist:web` after a page change or `npm run dist:host` after a Rust change, then start `dist/app/commits`. An installed Commits that is running takes over the launch, so close it first.
- **Extension**: `npm run compile` in `apps/vscode`, then start VS Code with `code --extensionDevelopmentPath=<path to apps/vscode>`. `cargo xtask install-vscode` installs a packaged build instead.

The [control channel](control-channel.md) shows the messages and logs of a running desktop app. Before a pull request, run the checks in [CONTRIBUTING.md](../../../CONTRIBUTING.md#check-your-change).
