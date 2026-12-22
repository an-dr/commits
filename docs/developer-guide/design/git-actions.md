# Git actions

Everything that changes a repository: files, commits, branches, tags, remotes, and submodules.

## Purpose

Turns one page message into the Git commands that do it, and reports how it went. Asking the user for confirmation and options is the page's work, before the message is sent.

## Behaviour

- One message is one action. It answers with `status`: `null`, or the text to show.
- An action with several Git commands runs them in order and stops at the first failure. Nothing is rolled back.
- Clean up branches is the exception: it tries every branch and lists the ones Git refused to delete. It never deletes the checked-out branch, and a merged `main` or `master` stays.
- `stageFiles`, `unstageFiles`, and `discardFiles` without a file are an error: `Nothing to do.` So is a commit without a message: `A commit needs a message.`
- Fetch reads all remotes.
- Forced pushes use `--force-with-lease`, so commits that someone else pushed are not overwritten unseen.
- Every action that may reach a remote can ask for a password: fetch, pull, push, submodule updates, and the fetch before branches are cleaned up; see [Runtime](../architecture/runtime.md#git-asks-for-a-password).

| Area         | Messages                                                                                                                                             |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Files        | `stageFiles`, `unstageFiles`, `discardFiles`, `cleanWorkingTree`                                                                                     |
| Commits      | `commitChanges`, `checkoutCommit`, `cherrypickCommit`, `revertCommit`, `resetToCommit`, `setAuthorIdentity`                                          |
| Branches     | `createBranch`, `checkoutBranch`, `renameBranch`, `deleteBranch`, `pruneLocalBranches`                                                               |
| Joining work | `mergeBranch`, `mergeCommit`, `rebase`, `inProgressAction`                                                                                           |
| Tags         | `addTag`, `deleteTag`, `pushTag`                                                                                                                     |
| Remotes      | `remoteOperation`, `pushBranch`, `pullBranch`, `deleteRemoteBranch`, `addRemote`, `renameRemote`, `removeRemote`, `setRemoteUrl`, `setDefaultRemote` |
| Submodules   | `submoduleUpdate`                                                                                                                                    |

`inProgressAction` continues or aborts a merge, rebase, cherry-pick, or revert. It first checks that Git is still stopped in the operation the page showed, and refuses otherwise: `The repository operation has changed. Refresh and try again.` There is no Skip.

In the extension no action opens an editor: Git keeps the message it prepared. The desktop app leaves the editor Git is configured with.

## Interfaces

| Part      | Code                                                                                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logic     | `run_action` in `crates/core/src/action.rs`: one variant of `Action` for each message                                                                            |
| Desktop   | `run_action` in `apps/commits/host/src/backend/working_tree_actions.rs` hands the message to the core                                                            |
| Extension | `ACTIONS` in `apps/vscode/src/extension/messageHandler.ts` lists the messages, and `runAction` in `packages/core-backend/src/coreHost.ts` hands them to the core |

## Failure cases

- **Git fails**: the status is its error text.
- **Git takes too long**: the host stops it after 10 minutes, or 20 for an action that may ask for a password, and the status says so.
- **No repository is open**: the status says so, and Git is not started.

## Limits

- Conflicts are resolved outside Commits, in an editor or a merge tool.
