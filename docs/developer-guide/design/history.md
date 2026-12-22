# History

Loading what the graph shows: branches, commits, and commit sizes.

## Purpose

Answers `loadBranches`, `loadCommits`, `commitStats`, and `remoteTags`. Drawing the graph is the page's work, in `packages/core-ui-widgets/src/graph.ts`.

## Behaviour

**Branches.** The checked-out branch comes first. Remote branches are named `remotes/<remote>/<branch>`. The answer also holds upstreams, remotes, the default push remote, tags, and how far the branch is ahead or behind. `isRepo` is false when Git cannot list branches.

**Commits.**

- Without a selected branch, the history covers all branches and tags, and the remote branches when they are shown.
- Commits are in date order, but never before their children.
- The host reads one commit more than asked for. If it is there, `moreCommitsAvailable` is true and the page offers Load More Commits.
- With uncommitted changes, the first commit is the row `*`, whose parent is the checked-out commit.

**Commit sizes.** The page asks only for rows in sight and a margin around them, at most 100 commits per request, and once per commit, because a commit never changes. In a partial clone, commits whose files are missing are left out of the answer; the files are downloaded only when the user asks for it.

**Remote tags** come over the network, so nothing waits for them.

**Cache.** The desktop host keeps up to 24 histories per repository, one for each combination of branches and limits. An action or a change to Git's data drops them all. The working tree is read again every time. The extension has no such cache.

## Interfaces

| Host      | Code                                                                                                  |
| --------- | ----------------------------------------------------------------------------------------------------- |
| Desktop   | `GitGraphBackend` in `apps/commits/host/src/backend/graph_backend.rs`                                 |
| Extension | `loadBranches`, `loadCommits`, `commitStats`, and `remoteTags` in `packages/core-backend/src/queries` |

## Failure cases

- **The history cannot be read**: the answer has an `error`, shown in place of the graph unless a soft refresh failed, which keeps the rows.
- **No commits yet**: an empty list without an error.
- **The remote does not answer**: the tags are `null`, and nothing is shown.

## Limits

- The desktop app loads at most 2,000 commits; the extension has no limit.
- The extension can show the author or the commit date, and can hide the uncommitted row. The desktop app always uses the author date and shows the row.
