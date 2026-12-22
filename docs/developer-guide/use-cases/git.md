# Git use cases

Everyday work with a repository: reading its history and changing it.

## Reading history

### UC-GIT-01: See how the branches of a repository relate

- **Actor**: Developer.
- **Goal**: understand what was done where before changing anything.
- **Flow**: open a repository; scroll the graph; load more commits when it ends.
- **Success**: every shown commit has a line to its parents, and branches and tags are at the commits they point to.

### UC-GIT-02: See what a commit changed

- **Actor**: Developer.
- **Goal**: learn what a commit did and who made it.
- **Flow**: click a commit → select a file.
- **Success**: the details show the author, message, and changed files; the diff shows the file's changed lines.

### UC-GIT-03: Compare two commits

- **Actor**: Developer.
- **Goal**: see the difference between two points in history.
- **Flow**: select one commit → add a second to the selection.
- **Success**: the file list shows what differs between the two, and which one is older.

### UC-GIT-04: See changes made outside Commits

- **Actor**: Developer.
- **Goal**: trust the graph while working in an editor or a terminal.
- **Flow**: commit, switch branches, or edit a file outside Commits.
- **Success**: the graph and the changes update on their own, and the scroll position and the open commit stay.

## Changing the repository

### UC-GIT-05: Commit chosen files

- **Actor**: Developer.
- **Goal**: record part of the current work with a message.
- **Flow**: click the uncommitted row → stage files → write a title and description → Commit.
- **Success**: the new commit is on the current branch with only the staged files, and the other changes are still there.

### UC-GIT-06: Start a branch from any commit

- **Actor**: Developer.
- **Goal**: begin separate work at a chosen point.
- **Flow**: right-click a commit → Create Branch… → enter a name.
- **Success**: the branch's label appears at that commit.

### UC-GIT-07: Bring another branch's work into the current one

- **Actor**: Developer.
- **Goal**: combine finished work.
- **Flow**: right-click a branch → Merge into current branch… → confirm.
- **Success**: the current branch contains the other's commits. When Git finds conflicts, Commits says that a merge is in progress and offers to continue or abort it. The desktop app does not do this yet (BUG-010 in [Technical debt](../techdebt.md)).

### UC-GIT-08: Exchange work with a remote

- **Actor**: Developer.
- **Goal**: get others' commits and publish their own.
- **Flow**: Fetch, Pull, or Push in the toolbar; enter a password when asked.
- **Success**: the local and remote branch labels show the new positions. When the remote refuses, Git's reason is shown.

### UC-GIT-09: Undo work

- **Actor**: Developer.
- **Goal**: take back a commit or discard changes.
- **Flow**: right-click a commit → Revert… or Reset current branch to this Commit…; or discard a file in the changes list.
- **Success**: the branch or the files are in the chosen state, and nothing was lost without a confirmation.
