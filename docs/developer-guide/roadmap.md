# Roadmap

Where Commits goes next. What exists today is described in the [developer guide](index.md), and what has shipped is in the [changelog](../../CHANGELOG.md).

## Goal

One core, two hosts. The page is already shared in `packages/`; the logic behind it is written twice, in Rust for the desktop app and in TypeScript for the VS Code extension, and the copies have drifted. That logic moves into one Rust core, so a fix lands once and reaches both ([ADR-028](architecture/adr/ADR-028-keep-the-git-logic-in-one-rust-core.md)).

## Plan: one Rust core for both products

```mermaid
flowchart TB
  core["commits-core<br/>rules, Git arguments, parsing"]
  core --> git["Git interface"]
  core --> files["Files interface"]
  git --> g1["Desktop: commits-git"]
  git --> g2["Extension: Node.js"]
  files --> f1["Desktop: Rust files"]
  files --> f2["Extension: Node.js"]
```

The core takes a page message and returns the reply. Whatever it needs from the system, it asks for through an interface that it defines and each host implements.

- **The core touches nothing itself.** It starts no process, opens no file, and uses no thread, clock, or network.
- **The desktop app loads no WebAssembly.** It links the core as an ordinary crate, so [ADR-016](architecture/adr/ADR-016-replace-wasm-component-with-native-bones-module.md) still holds. The extension loads it as one `.wasm` file, the same on every platform.

### The interfaces

| Interface | Operations                                                                                                                                                        | Desktop app           | Extension | Tests            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------- | ---------------- |
| Git       | Run one command in the repository, with arguments, input, environment, a time limit, and whether it may ask for a password; get exit code, output, and error text | `crates/git`          | Node.js   | Prepared answers |
| Files     | Read, write, list, rename, and delete a file of the repository; say which of several files exist; make a temporary copy of Git's index                            | Rust's file functions | Node.js   | Files in memory  |

Rules for both:

1. **Small.** An operation is added only when the core needs it, never because a host has it.
2. **Inside the open repository.** The core passes paths relative to the repository, and the host refuses any path that leads outside.
3. **Asynchronous.** Node.js answers later, and WebAssembly cannot wait for it. The core reads like ordinary code, `git.run(...).await`; a small layer hands each request to the host and continues when the answer arrives. Several requests can run at the same time.

### What goes where

| In the core                                                   | In each host                                                     |
| ------------------------------------------------------------- | ---------------------------------------------------------------- |
| Which Git commands to run, in what order, with what arguments | Running them, limiting how many run at once, stopping a hung one |
| Reading Git's output                                          | Caching                                                          |
| Building the replies for the page                             | Sending and receiving page messages                              |
| Checking values that come from the page                       | Password prompts                                                 |
| Working tree diffs, and finding renamed files                 | File watching                                                    |
| Reading and saving reviews in `.commits/`                     | Settings, recent repositories, and secrets                       |
| Merge and rebase state                                        | Updates, installation, windows, and VS Code's own interface      |

The code comes mostly from the desktop app: `graph_backend.rs`, `working_tree_actions.rs`, and `review_store.rs` in `apps/commits/host/src/backend`. It is not moved unchanged, because it runs Git and opens files itself. Where the products differ, the correct behaviour is taken, not the Rust one: the merge and rebase state comes from the extension.

### Stages

Each stage is one branch, and the preparation is a branch of its own that changes no product code. Each numbered iteration is one reviewable change that leaves both products working, and deletes the TypeScript it replaces.

### Preparation: documentation and plan

A refactoring needs a description of what must stay the same. This branch writes it down first, so that both can be checked against it.

| #   | Iteration                                                                                          | Done when                                                                                          |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 0.1 | Document what a newcomer had to read code for: page internals, settings, repositories, and testing | A new reader answers the newcomer questions and a set of change tasks from the documentation alone |
| 0.2 | Correct the pages and READMEs that contradict the code                                             | The known errors are gone                                                                          |

### Stage 1: fix the drift and prove the approach

| #   | Iteration                                                                                                                                                 | Done when                                                                                             |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| 1.1 | Desktop: send the merge and rebase state the page expects, with rebase progress and branch (BUG-010)                                                      | The banner shows Continue and Abort during a merge and a rebase                                       |
| 1.2 | Desktop: list the files and line counts of a merge commit (BUG-011)                                                                                       | A merge shows its changes against the first parent                                                    |
| 1.3 | Extension: ignore the user's external diff tool (BUG-012)                                                                                                 | The diff panel shows a diff with `diff.external` set                                                  |
| 1.4 | Shared cases: a repository recipe, a page message, and the expected reply, run by both backends                                                           | CI runs the same cases against Rust and TypeScript, starting with 1.1 to 1.3                          |
| 1.5 | Create `crates/core`, describe it in the structure page, and move the Rust Git output parsers into it                                                     | The desktop app uses them from there, and CI builds the crate for WebAssembly                         |
| 1.6 | Load the core in the extension and use its parsers                                                                                                        | `gitOutputParsers.ts` is deleted, and the packaged extension passes its tests on Windows and Linux    |
| 1.7 | Define the Git and Files interfaces, and try the asynchronous layer on one action, `stageFiles`, and one query with several rounds, finding renamed files | Both hosts run the two through the core, and tests run them with prepared answers and files in memory |

Results, measured on Windows on ARM:

| Condition                       | Result                                                                                                                               |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| The extension starts as before  | The core is 365 KB. It is read and compiled when first needed, in about 1 ms                                                         |
| Building stays simple           | `npm` commands build the core. They need Rust with the `wasm32-unknown-unknown` target, and say how to install it when it is missing |
| Errors can be traced            | A failure names the operation, the Rust file, and the line                                                                           |
| The asynchronous layer is quick | Listing 500 changed files takes about 50 ms, of which 2 ms are outside Git                                                           |

**Decision after stage 1:** go on only if the packaged extension starts without a noticeable delay, building it stays simple for contributors, and an error in the core can be traced to its source. Otherwise keep the shared cases, which catch drift on their own, and stop here.

If only the asynchronous layer is slow or hard to debug, keep the core and split each query by hand into the commands to run and what to do with their results. The interfaces and the boundary stay the same.

### Stage 2: Git actions

| #   | Iteration                                                                 | Done when                                                           |
| --- | ------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| 2.1 | Move the branch, tag, commit, and merge actions                           | Shared cases cover each action                                      |
| 2.2 | Move the working tree actions: unstage, discard, clean, stash, and commit | Shared cases include renamed and untracked files                    |
| 2.3 | Move the remote and submodule actions                                     | Fetch behaves the same in both                                      |
| 2.4 | Move Continue and Abort                                                   | Both refuse when the operation has changed since the page showed it |

### Stage 3: Git queries

| #   | Iteration                                                     | Done when                                                                                              |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| 3.1 | Move the branches, remote tags, and author identity           | Both ask the same remote for tags                                                                      |
| 3.2 | Move the commit details, file counts, and comparison          | The first commit has no parents in both                                                                |
| 3.3 | Move the full diff                                            | Binary files, Windows line endings, and text that is not UTF-8 give the same reply                     |
| 3.4 | Move the working tree changes                                 | Both hosts find unstaged renames through the Files interface                                           |
| 3.5 | Move the commit history and commit sizes                      | Loading a large repository is no slower than before in either product, and both stop at the same limit |
| 3.6 | Move the merge and rebase state, and the Git reads of reviews | Shared cases cover every operation Git can leave in progress                                           |

### Stage 4: the smaller copies

| #   | Iteration                                                                                                                                                                                                       | Done when                                                                                |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 4.1 | Keep one settings list, with its defaults, validation, and migration                                                                                                                                            | A check fails when Rust, TypeScript, or the extension's `package.json` differ            |
| 4.2 | Build the page's settings in one place                                                                                                                                                                          | `commitPanel.autoTabHeight` and `experimental.newGraphVisual` work in the extension      |
| 4.3 | Keep one copy of the agent instructions and the avatar address rule                                                                                                                                             | Neither is written in two languages                                                      |
| 4.4 | Move the review storage: names, reading, saving, and deleting in `.commits/`                                                                                                                                    | `reviewStore.ts` and `review_store.rs` are gone, and both products read the same reviews |
| 4.5 | Remove what is left of `packages/core-backend`                                                                                                                                                                  | The extension's status bar and blame use the core, and the package is gone               |
| 4.6 | Remove the `commits-editor` program from the desktop app: the core tells Git to open no editor. `crates/git` now offers the password prompt only when `commits-editor` is there too, so change that check first | The release no longer contains it, and password prompts still work                       |

### Stage 5: AI setup without a command per platform

**Not decided yet.** This stage takes an ADR of its own before its first iteration.

The extension ships the `bones-ai` command for three platforms and has no AI setup on the others. `bones-ai` is written once already; what ties it to a platform is that it opens files itself.

| #   | Iteration                                                                                        | Where   | Done when                                                                                    |
| --- | ------------------------------------------------------------------------------------------------ | ------- | -------------------------------------------------------------------------------------------- |
| 5.1 | Put file access behind an interface, as the core does, with the present behaviour as its default | bones   | Its tests pass unchanged, and the desktop app and the command behave as before               |
| 5.2 | Accept Windows paths when built for WebAssembly, and leave links to the native build             | bones   | The library builds for WebAssembly, and its tests also pass against an in-memory file system |
| 5.3 | Move the bones submodule, and add AI setup to the WebAssembly file                               | Commits | Installing, inspecting, updating, and removing skills gives the same files as the command    |
| 5.4 | Use it in the extension through Node.js file access, and drop the commands and their CI job      | Commits | AI setup works on macOS and Linux ARM64, and the package holds no executable                 |

The bones iterations land in the bones repository first ([ADR-003](architecture/adr/ADR-003-treat-vendored-bones-as-read-only-upstream.md)). This stage needs only stage 1, so it can move earlier.

### Behaviour to settle

The products differ today in the cases below. The iteration that moves the logic applies the choice to both and adds a shared case for it.

| Iteration | Case                               | Proposed behaviour                                         |
| --------- | ---------------------------------- | ---------------------------------------------------------- |
| 3.1       | Which remote is asked for tags     | The default push remote, then `origin`, then the first one |
| 3.3       | Binary file in the full diff       | Say that it is binary; never send it as text               |
| 3.3       | New file with Windows line endings | Leave the carriage returns out of the diff                 |
| 3.5       | Histories over 2,000 commits       | No fixed limit; load more on request                       |
| 4.3       | Avatar address                     | Trim and lower-case the email                              |

## Not built yet

- macOS builds; CI builds Windows x64, Windows ARM64, and Linux x64.
- An in-app log viewer; diagnostics are written to `commits.log` ([troubleshooting](../user-guide/troubleshooting.md)).
- A tray icon.
- A decision on inline blame, which is bound to the editor in the extension; its settings are stored but have no standalone surface ([settings](../user-guide/reference/settings.md)).
- Performance figures for a very large repository, such as 100,000 commits.

## Out of scope

- Git operations `git` itself cannot perform, such as custom merge algorithms or in-app conflict resolution beyond invoking a merge tool.
- Hosting-provider integrations beyond the existing pull-request URL templates.
- bones' renderer, egui, audio, or game-core paths; Commits uses only the web panel.
