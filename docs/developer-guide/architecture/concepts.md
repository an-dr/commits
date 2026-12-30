# Concepts

Rules that hold in every part of Commits.

## Two hosts, one page

A *host* is the process behind the page: the native host in the desktop app, the extension host in VS Code. The page never knows which one it talks to; it sends the same [messages](../design/page-messages.md) to both.

- What the page does in both products belongs in `packages/`; adding it under `apps/commits/web` hides it from the extension. What both hosts must do alike belongs in `crates/core`, [below](#one-core-for-both-products).
- Settings belong to the host. The page asks for a change with a message, and the host stores it in [its settings file](../../user-guide/reference/settings.md) or in VS Code's configuration.

## Dependencies point one way

- A shared package imports only from the layers before it, and only what the other package exports ([ADR-029](adr/ADR-029-keep-the-shared-page-in-layered-packages.md)). `npm run check` fails otherwise.
- Commits does not fork or patch `bones` locally; it consumes published `bones` packages ([ADR-030](adr/ADR-030-consume-bones-v7-packages-and-portable-ai.md)). A capability any application could use belongs in `bones` ([ADR-012](adr/ADR-012-generic-capabilities-belong-upstream.md)).

## Git is a command

Commits runs the installed `git` and reads its output. What Git refuses, Commits refuses, and shows Git's own words.

- **Reads take no locks.** A read runs with `GIT_OPTIONAL_LOCKS=0`, so a refresh never makes a Git command in the user's terminal fail.
- **Values from the page are not trusted as options.** A branch name that starts with `-` is left out of the history query, and a revision is checked before a diff uses it. Arguments are passed as a list, never through a shell.
- **The repository's own index is not used for calculations.** Finding renames among untracked files works on a temporary copy.

## One core for both products

What both products must do the same way belongs in `crates/core` ([ADR-028](adr/ADR-028-keep-the-git-logic-in-one-rust-core.md)). The desktop app calls it as ordinary Rust. The extension compiles `commits_core.wasm` when it first needs it, which takes a few milliseconds, and runs every call and operation in a new instance, so one that fails leaves nothing behind.

The core touches nothing itself. When an operation needs Git or a file, its `async` function asks through `System`, and the host does the work:

1. The host starts the operation and gets a list of requests, such as three Git commands.
2. It carries them out at the same time, and resumes the operation with all the answers.
3. This repeats until the operation returns its reply.

- **A request is placed when its method is called, not when its result is awaited.** Call several methods first and await them afterwards, and they run together.
- **A host always answers.** A command that fails or is stopped is an answer too, and the core decides what it means.
- **A path from the page never leads out of the repository.** The host refuses such a path when the core reads, lists, writes, moves, or deletes a file of the working tree. Three requests are not confined, because a linked worktree or a submodule keeps its Git files elsewhere: `FilesExist`, `ReadGitFiles`, and `CopyIndex`. The core gives them only paths that Git printed.
- **The host deletes the temporary copies of Git's index** when the operation ends, even when the core fails.

A failure in the core reaches the extension as an error that names the call and the Rust source line.

## The window never waits for Git

- The native host runs each query and action on a background thread. The result returns through a channel that `CommitsCore` empties on every engine tick, so only one thread changes the state.
- The extension host uses asynchronous calls.
- Each host runs at most eight Git processes of the core at once: `GitRunner` in the desktop app, `runGit` in the extension, for all its views together. A command that hangs holds its place until its time limit. The few commands that the extension still runs through simple-git have a limit of their own.
- An answer can arrive after the user has moved on. Both hosts drop a full diff, a comparison, or an unfinished-operation state that a newer request overtook. The desktop app does the same with health checks and watcher events.

## Failures

- An action answers with a `status`: `null` when it worked, otherwise the text to show. A failure never closes the page or loses the user's place.
- A query that fails answers with empty data, and with an `error` where the page has a place to show it. The same goes for one the core cannot read: `failed_query` in `crates/core/src/query.rs` builds the reply, because the page waits for one.
- The core gives every Git command a time limit, the same in both products. Reads: 60 seconds, 5 minutes for those that may download files of a partial clone, and 10 minutes for blame. Actions: 10 minutes for local ones, long enough for hooks, and 20 for those that may ask for a password. A command over its limit is stopped and fails with "Git command timed out." The desktop app's own reads outside the core, such as the health check, stop after 15 seconds.

## Refreshing keeps the user's place

A *soft* refresh rereads the repository and keeps the scroll position and the open commit. A *hard* one shows the loading state. Everything the user did not ask for is soft: file changes, and the reread after an action.

## Repository data and user data

- What belongs to one repository, such as reviews, is in its `.commits/` folder ([ADR-021](adr/ADR-021-keep-repository-data-in-the-commits-folder.md)).
- What belongs to the user is in `~/.commits/`: settings, and the installed app with its state.

| State                                                       | Desktop app                                      | Extension                   |
| ----------------------------------------------------------- | ------------------------------------------------ | --------------------------- |
| Reviews and exports                                         | `.commits/` in the repository                    | The same                    |
| Settings, shown columns included                            | `~/.commits/settings.json`                       | VS Code's user settings     |
| Last repository                                             | `commits-state.json` in the app's `state` folder | VS Code's workspace storage |
| Recent repositories                                         | The same file                                    | None                        |
| List of repositories, without those added by hand           | Not kept                                         | VS Code's workspace storage |
| Selected branches, panel sizes, and the last loaded commits | The page's `localStorage`                        | The webview's state         |
| Diff text size, panel modes, and the last clean-up choices  | The page's `localStorage`                        | The page's `localStorage`   |
| Author pictures                                             | With the page's state                            | VS Code's global storage    |
| GitHub sign-in                                              | The system's keychain                            | None                        |

## Stable contracts

The command line, themes, repository sources, and health verdicts are used by other programs and are kept compatible ([ADR-026](adr/ADR-026-publish-stable-contracts-for-callers.md)). Page messages are internal: both sides ship together and may change together.

## Words with a special meaning

| Word             | Meaning here                                                                           |
| ---------------- | -------------------------------------------------------------------------------------- |
| Host             | The process behind the page                                                            |
| Page             | The web content that shows the graph; the same source in both products                 |
| Surface          | One place in VS Code that shows a page: the tab or a sidebar view                      |
| Covering view    | A view shown in place of the graph: a review, the review list, or the agent's progress |
| Uncommitted row  | The first row of the graph, with the id `*`, that stands for the working tree          |
| Guest, component | The WebAssembly backend that older ADRs describe; ADR-016 replaced it                  |
