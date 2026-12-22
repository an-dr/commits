# Repositories

How each product finds repositories, lists them, and chooses the one shown.

## Purpose

Fills the repository selector and decides which repository every other part works on. One repository is shown at a time.

## Behaviour

**Desktop app**

- A folder given on the command line or chosen by the user is searched to four levels below it, inside repositories too, so clones and submodules are found. Hidden folders, `node_modules`, `target`, `dist`, `out`, and `build` are skipped. The search ends at 200 repositories or 20,000 folders.
- The repositories found replace the list, and the first one is opened.
- Started without a path, the app opens the last repository again. When its folder is gone, or on the first start, it shows the chooser with the recent repositories and the [repository sources](../../user-guide/reference/repository-sources.md).
- Choosing another repository starts watching it, reads its health and agent progress, and puts it first in the recent list, which holds ten.

**Extension**

- Each workspace folder is searched. The setting `commits.vsc.maxDepthOfRepoSearch` says how many levels below it, and is 0 at first. The search stops at the first repository on a path.
- Submodules are listed under their repository from Git's own report, not from the search.
- A repository added with **Commits: Add Git Repository…** stays in the list until the window closes.
- `GitStatusMonitor` holds the selection. The tab, the sidebar, and the status bar all follow it.

Both products treat a `.git` file like a `.git` folder, so worktrees and submodules open like any repository.

## Interfaces

| Part               | Desktop app                                                    | Extension                                             |
| ------------------ | -------------------------------------------------------------- | ----------------------------------------------------- |
| Search             | `crates/os/src/discover.rs`                                    | `apps/vscode/src/git/repoSearch.ts`                   |
| List               | `apps/commits/host/src/backend/repo_manager.rs`                | `apps/vscode/src/repoManager.ts`                      |
| Selection          | `select_repository` in `apps/commits/host/src/backend/core.rs` | `apps/vscode/src/gitStatusMonitor.ts`                 |
| Recent, last shown | `apps/commits/host/src/backend/state.rs`                       | `apps/vscode/src/extensionState.ts` (last shown only) |

The page gets the list as `loadRepos` and answers a choice with `selectRepo`.

## Failure cases

- **The path is missing, a file, or holds no repository**: at start the chooser names the reason; from a second launch it is a notice, and the open repository stays.
- **No repository in the workspace**: the extension's commands say so, and it keeps watching for a new `.git`.
- **A listed repository was deleted**: the extension removes it when the page asks for the list again.

## Limits

- The search differs between the products: only the desktop app looks inside repositories.
