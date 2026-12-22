# History

Loading what the graph shows: branches, commits, and commit sizes.

## Purpose

Answers `loadBranches`, `loadCommits`, `commitStats`, and `remoteTags`. Drawing the graph is the page's work, in `packages/core-ui-widgets/src/graph.ts`.

## Behaviour

**Branches.** The checked-out branch comes first. Remote branches are named `remotes/<remote>/<branch>`. The answer also holds upstreams, remotes, the default push remote, tags, and how far the branch is ahead or behind. `isRepo` is false only when there is no repository.

**Commits.**

- Without a selected branch, the history covers all branches and tags, and the remote branches when they are shown.
- Commits are in date order, but never before their children.
- The host reads one commit more than asked for. If it is there, `moreCommitsAvailable` is true and the page offers Load More Commits.
- With uncommitted changes, the first commit is the row `*`, whose parent is the checked-out commit. It is there only when that commit is among the ones shown.

**Commit sizes.** The page asks only for rows in sight and a margin around them, at most 100 commits per request, and once per commit, because a commit never changes. In a partial clone, commits whose files are missing are left out of the answer; the files are downloaded only when the user asks for it.

**Remote tags** come over the network, so nothing waits for them. Asked is the default push remote, else `origin`, else the first one.

**Cache.** The desktop host keeps what Git printed for the history and the references: up to 48 outputs and 64 MB per repository, enough for about 24 combinations of branches and limits. An action or a change to Git's data drops them all. The core marks the commands whose output may be kept; the working tree is never among them. The extension has no such cache.

## Interfaces

| Part      | Code                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| Logic     | `branches.rs`, `history.rs`, and `sizes.rs` in `crates/core/src/query`                                                   |
| Desktop   | `GitQueries` in `apps/commits/host/src/backend/queries.rs`; the cache is `output_cache.rs` beside it                     |
| Extension | `QUERIES` in `apps/vscode/src/extension/messageHandler.ts`, and `answerQuery` in `packages/core-backend/src/coreHost.ts` |

## Failure cases

- **The history cannot be read**: the answer has an `error`, shown in place of the graph unless a soft refresh failed, which keeps the rows.
- **No commits yet**: an empty list without an error.
- **The remote does not answer**: the tags are `null`, and nothing is shown.

## Limits

- The extension can show the author or the commit date, and can hide the uncommitted row. The desktop app has no such settings: it uses the author date and shows the row.
