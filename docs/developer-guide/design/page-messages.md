# Page messages

How the page and its host talk to each other.

## Purpose

One message format lets the same page run in both products. The types in [`packages/core-protocol/src/types.ts`](../../../packages/core-protocol/src/types.ts) are the definition; this page describes the rules around them.

## Behaviour

- A message is a JSON object with a `command`. The page sends a `RequestMessage`, the host a `ResponseMessage`.
- An answer has the same `command` as its request.
- **Queries** answer with data. **Actions** answer with `status`, which is `null` on success or the text to show.
- The host also sends messages nobody asked for: `refresh`, `loadRepos`, `agentProgress`, `reviewsChanged`, and `showView`.
- Answers may arrive in any order. Where that matters, the answer names what it belongs to: `commitStats`, `reviewStore`, and `reviewGit` carry a `requestId`, and `commitFileStats` the commit.
- An answer that comes too late is dropped by the side that can tell:

| Answer                                | Dropped by                                                                                            |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `commitDetails`, `commitFileStats`    | The page, when another commit is open                                                                 |
| `commitStats`                         | The page, by `requestId`                                                                              |
| `fullDiffContent`, `commitComparison` | The desktop host, by a counter. Nobody in the extension (BUG-014 in [Technical debt](../techdebt.md)) |
| `loadBranches`, `loadCommits`         | Nobody; the page sends the next request only after the answer (BUG-013)                               |

- Messages that start with `standalone` exist only between the desktop app's own page code and its host. The shared packages never use them.

## Interfaces

| Side           | Sends                              | Receives                         |
| -------------- | ---------------------------------- | -------------------------------- |
| Page           | `sendMessage` in `core-ui-widgets` | `core-ui-graph-view/src/main.ts` |
| Desktop host   | `CommitsCore::send_page`           | `CommitsCore::receive_page_json` |
| Extension host | `bridge.post`                      | `messageHandler.ts`              |

In the desktop app, `apps/commits/web/src/vscode-api.ts` provides the interface VS Code gives a webview, so the shared code calls the same functions in both.

To add a message:

1. Define its types in `packages/core-protocol/src`: a query in `git/queries.types.ts`, an action in `git/actions.types.ts`, anything else in `types.ts`.
2. Handle the answer in `packages/core-ui-graph-view/src/main.ts`.
3. Add its texts to `l10nContract.ts` in `core-protocol` and `l10n.ts` in `webview-shell`. To show it as running work, name it in `ACTIVITY_LABELS` in `activityIndicator.ts`.
4. For an action, add a variant to `Action` in `crates/core/src/action.rs`; the desktop host then answers it. For the extension, name it in `ACTIONS` in `messageHandler.ts`, and in `REPO_CHANGING_COMMANDS` in `graphSurface.ts` when it changes the repository.
5. For a query, answer it in both hosts: in `receive_page_json` in `core.rs`, and in `messageHandler.ts` with the logic in `packages/core-backend/src`, listed in that package's `exports`.
6. Test it in both hosts, as [Testing](../contributing/testing.md) describes.

## Failure cases

- Neither host answers a command it does not know. The page keeps waiting for it.
- The desktop host drops a message that is not valid JSON.

## Limits

- TypeScript checks the page and the extension against the types. The Rust host builds its answers by hand, and only the [shared cases](../contributing/testing.md#shared-cases) check them, so a renamed field in any other answer is found only by running the app.
- Messages have no version: page and host always ship together.
