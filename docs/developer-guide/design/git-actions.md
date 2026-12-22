# Git actions

Everything that changes a repository: files, commits, branches, tags, remotes, and submodules.

## Purpose

Turns one page message into the Git commands that do it, and reports how it went. Asking the user for confirmation and options is the page's work, before the message is sent.

## Behaviour

- One message is one action. It answers with `status`: `null`, or the text to show.
- An action with several Git commands runs them in order and stops at the first failure. Nothing is rolled back.
- Clean up branches is the exception: it tries every branch and lists the ones Git refused to delete. It never deletes the checked-out branch, and a merged `main` or `master` stays.
- `stageFiles` without a file is an error: `Nothing to do.`
- Forced pushes use `--force-with-lease`, so commits that someone else pushed are not overwritten unseen.
- Fetch, pull, push, and submodule updates can ask for a password; see [Runtime](../architecture/runtime.md#git-asks-for-a-password).

| Area         | Messages                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files        | `stageFiles`, `unstageFiles`, `discardFiles`, `cleanWorkingTree`                                                                                     |
| Commits      | `commitChanges`, `checkoutCommit`, `cherrypickCommit`, `revertCommit`, `resetToCommit`, `setAuthorIdentity`                                          |
| Branches     | `createBranch`, `checkoutBranch`, `renameBranch`, `deleteBranch`, `pruneLocalBranches`                                                               |
| Joining work | `mergeBranch`, `mergeCommit`, `rebase`, `inProgressAction`                                                                                           |
| Tags         | `addTag`, `deleteTag`, `pushTag`                                                                                                                     |
| Remotes      | `remoteOperation`, `pushBranch`, `pullBranch`, `deleteRemoteBranch`, `addRemote`, `renameRemote`, `removeRemote`, `setRemoteUrl`, `setDefaultRemote` |
| Submodules   | `submoduleUpdate`                                                                                                                                    |

`inProgressAction` continues or aborts a merge, rebase, cherry-pick, or revert. The extension first checks that the same operation is still running; the desktop app leaves that to Git.

## Interfaces

| Host      | Code                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| Both      | `stageFiles` in `crates/core/src/working_tree.rs`                                                             |
| Desktop   | `run_action` in `apps/commits/host/src/backend/working_tree_actions.rs`                                       |
| Extension | `packages/core-backend/src/actions`; fetch, pull, and push in `apps/vscode/src/extension/remoteOperations.ts` |

## Failure cases

- **Git fails**: the status is its error text.
- **Git takes too long**: the desktop app stops it, and the status says so. The extension does the same for `stageFiles`.
- **No repository is open**: the status says so, and Git is not started.

## Limits

- Conflicts are resolved outside Commits, in an editor or a merge tool.
- Fetch reads all remotes in the desktop app, and Git's default remote in the extension.
