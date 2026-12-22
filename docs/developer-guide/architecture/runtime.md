# Runtime

The flows to know before changing how the page and its host work together. The parts are described in [Structure](structure.md).

## The desktop app starts

1. The launcher starts the newest installed build and exits. A second start hands its arguments to the running window.
2. On the first engine tick, `CommitsModule` opens the page.
3. The page sends `standaloneReady`, receives its settings, and applies them.
4. It then builds the graph view and sends `standaloneViewReady`. From here the host may send repository messages.
5. The host selects the repository from the command line, else the last one shown. Without either, it asks the user for one.

Settings come first so that the graph is drawn once, with the right colours and columns.

**On failure**: a page that never answers leaves an empty window; the reason is in `commits.log` ([Troubleshooting](../../user-guide/troubleshooting.md)).

## The history loads

```mermaid
sequenceDiagram
  participant P as Page
  participant H as Host
  participant G as git
  P->>H: selectRepo, loadBranches
  H->>G: branches, remotes, tags
  H-->>P: loadBranches
  P->>H: loadCommits
  H->>G: log, show-ref, status
  H-->>P: loadCommits
  P->>H: commitStats for rows in sight
```

1. The page asks for the branches first. The answer says whether the folder is a repository at all.
2. It then asks for the commits. The host runs the history and reference reads at the same time.
3. The page draws the graph. Only then does it ask for what is slow: commit sizes for the rows in sight, and the tags of the remote.

One load runs at a time: a request that arrives during a load is dropped and not repeated, so the graph can miss a change (BUG-013 in [Technical debt](../techdebt.md)). [History](../design/history.md) has the details.

**On failure**: the page shows Git's message and a retry button in place of the graph. A soft refresh that fails keeps the rows already shown. A repository without commits is not a failure.

## The user opens a commit

1. The page sends `commitDetails`. The host answers with the commit and its files, without line counts.
2. The page shows them and asks for the counts with `commitFileStats`, which can take much longer.
3. Selecting a file sends `fullDiffContent`. The host answers with the diff and both versions of the file.

**On failure**: a commit that cannot be read opens an error dialog. See [Diffs](../design/diffs.md).

## The user runs a Git action

```mermaid
sequenceDiagram
  participant P as Page
  participant H as Host
  participant G as git
  P->>H: createBranch
  H->>G: git branch
  G-->>H: exit code, error text
  H-->>P: createBranch, status
  P->>H: soft refresh
```

1. The page asks for confirmation where the action needs it, then sends one message.
2. The host runs Git and answers with a `status`.
3. The desktop host also forgets the cached history and reads the repository's health again. The extension tells its other surfaces to refresh.
4. The page rereads the repository when the status is `null`.

**On failure**: the page shows Git's error text and does not reread. An action that needs several Git commands stops at the first one that fails; what ran before it stays. See [Git actions](../design/git-actions.md).

## A file changes outside Commits

1. The watcher collects a burst of changes into one event: after 150 milliseconds of quiet in the desktop app, 750 in the extension.
2. The desktop host looks at what changed. A change to Git's own data drops the cached history and refreshes everything; any other file refreshes only the working tree.
3. The page does a soft refresh.

The extension ignores file events while it handles a message and for 1.5 seconds afterwards, so its own Git commands do not cause a refresh.

**On failure**: when a repository cannot be watched, the desktop app logs a warning and works without automatic refreshes.

## The extension's views stay in step

The tab and each sidebar view are separate pages, each with its own Git client and file watcher.

1. When a command listed in `REPO_CHANGING_COMMANDS` finishes in one view, successful or not, every other *visible* view gets `refresh`. The list and this logic are in `apps/vscode/src/extension/graphSurface.ts`.
2. The file watcher is the second way. Each view ignores only the events its own commands cause, but VS Code often does not report changes inside `.git`.
3. A hidden view gets no refresh and stops watching. When it is shown again its page is built anew: it draws the state saved last time, then loads. Until that load ends, it shows the old history.
4. A view with a review or another covering view open is not rebuilt, so that a comment being typed is not lost. It gets the repository list and `refresh` instead.

**When a view stays outdated**, check that the command is in the list (BUG-015), that the view was visible, and that no load was running when `refresh` arrived (BUG-013).

## Git asks for a password

1. Git starts the helper named in `GIT_ASKPASS`, which passes the question to the host.
2. The host shows it: the desktop app in the page, the extension in a VS Code input box.
3. The answer goes back to Git through the helper. Commits stores only the token of a GitHub sign-in, in the system's keychain, and answers later GitHub questions with it.

**On failure**: a cancelled question makes the Git command fail, and the action shows its error.
