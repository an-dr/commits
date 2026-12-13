<div align="center">
  <img src="./resources/icon.png" height="128"/>
  <samp>
    <h1>Commits – Git Graph for Visual Studio Code</h1>
    <h3>An MIT-licensed Git graph with visual history, branch actions, and repository controls.</h3>
  </samp>
</div>

## Provenance

This extension derives exclusively from the MIT-licensed
[neo-git-graph](https://github.com/asispts/neo-git-graph) codebase. The exact
upstream revision and copyright notices are recorded in [NOTICE.md](NOTICE.md).
It is an independent extension and is not affiliated with the original
Git Graph project.

## Features

- **Graph view**: See branches, tags, and uncommitted changes in one graph
- **Commit details**: Click a commit to see message, files, and diffs
- **Branch actions**: Create, checkout, rename, delete, and merge
- **Tag actions**: Create, delete, and push tags
- **Commit actions**: Checkout, cherry-pick, revert, and reset
- **Avatar support**: Optional avatars from GitHub, GitLab, or Gravatar
- **Working tree**: Stage, unstage, discard, and commit from the uncommitted row
- **Remotes**: Push branches (optionally with `--force-with-lease`), pull or delete remote branches, and add, rename, or remove remotes
- **Drag and drop**: Drag a branch or tag badge onto a commit to move, reset, or rebase onto it
- **Submodules**: A banner flags uninitialized or out-of-date submodules and updates them
- **Sidebar**: A source-control panel behind its own **Commits** icon in the Activity Bar, built from the graph tab's own widgets. Top to bottom: the repository selector with submodules; the checked-out branch with its ahead/behind counts and fetch, pull, and push buttons; the current commit's short hash, title, author, and date; the changes tree with stage, unstage, discard, in a box of its own; and the commit form at the bottom, a title and a description (Ctrl+Enter commits, amend fills in the last message). Branches and the graph stay in the editor tab, which a title-bar button opens, and a badge on the icon counts uncommitted changes
- **Status bar**: Like VS Code's Git items, the repository (click to switch), the branch or a detached HEAD's commit with the working-tree indicator (click to check out or create a branch)
- **Multi-repo**: Work with multiple repositories in one workspace
- **Devcontainer ready**: Works in remote and container environments

## Configuration

Settings shared with the Commits desktop app are named `commits.<name>`, and settings only this extension reads `commits-vsc.<name>`, so an entry copies between VS Code's `settings.json` and the app's unchanged. The main ones:

| Setting                              | Default         | Description                                        |
| ------------------------------------ | --------------- | -------------------------------------------------- |
| `commits.dateFormat`                 | `"Date & Time"` | `"Date & Time"`, `"Date Only"`, or `"Relative"`    |
| `commits-vsc.dateType`               | `"Author Date"` | `"Author Date"` or `"Commit Date"`                 |
| `commits.fetchAvatars`               | `true`          | Fetch avatars (sends email to external services)   |
| `commits.graphColours`               | 12 defaults     | Colors for graph lines                             |
| `commits.graphStyle`                 | `"rounded"`     | `"rounded"` or `"angular"`                         |
| `commits.initialLoadCommits`         | `300`           | Commits to load on open                            |
| `commits.loadMoreCommits`            | `100`           | Commits to load on demand                          |
| `commits-vsc.maxDepthOfRepoSearch`   | `0`             | Folder depth for repo search                       |
| `commits.showCurrentBranchByDefault` | `false`         | Show only current branch on open                   |
| `commits-vsc.showStatusBarItem`      | `true`          | Show status bar button                             |
| `commits.timeFormat`                 | `"system"`      | `"system"`, `"12h"`, or `"24h"` in the date column |
| `commits-vsc.statusBarIconOnly`      | `true`          | Hide the repository and branch names; keep icons   |
| `commits-vsc.showUncommittedChanges` | `true`          | Show uncommitted changes node                      |

## Installation

Each `vscode-v<version>` release of [an-dr/commits](https://github.com/an-dr/commits/releases) carries the extension as `commits-<version>.vsix`; install it with **Extensions: Install from VSIX...** or `code --install-extension commits-<version>.vsix`.

To build and install it from a checkout, run from the repository root:

```sh
cargo xtask install-vscode
```

## Development

The view, its protocol, and the Git backend come from the shared packages in this repository's [`packages/`](../../packages) folder, which the desktop app uses too. The extension takes them by path, so building it needs no other checkout:

```sh
npm ci
npm run compile
npm test
```

Open the graph with **Commits: View Git Graph** from the Command Palette or the **Commits** icon in the Activity Bar.

## License

MIT — see [LICENSE](LICENSE).

See [NOTICE.md](NOTICE.md) for the source baseline and attribution.
