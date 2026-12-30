<div align="center">
  <samp>
    <h1>Commits – Git Graph for Visual Studio Code</h1>
    <h3>An AI-friendly Git graph with visual history, branch actions, code reviews, and repository controls.</h3>
  </samp>
</div>

![Commits graph in a VS Code editor tab, with branches, the commit graph, and changed files](../../docs/README/vscode-extension.png)

## Works with AI agents

Let the AI agents you already use work with your code reviews, and see what they are doing. The extension calls no language model and needs no account or key.

- **AI support in one command.** **Commits: Add AI Support to Workspace...** copies skills into the workspace's `.ai/skills/` and lists them in its `AGENTS.md`, which coding agents read by themselves. An agent then knows how to fix the comments of a review, resolve each with a reply, or write a review for you to judge.
- **Your system stays as it is.** Nothing outside the workspace changes. **Commits: Remove AI Support from Workspace...** takes out everything it added and leaves your own text in `AGENTS.md` alone.
- **Agent progress in the status bar.** It names the agent and the part of its plan it works on, and stands out when the agent waits for your answer. A click opens the progress view in the Commits tab: what is done, what happens now, what comes next, and what the agent decided on its own. Any agent can report this way, through the open [Transparent Agent](https://github.com/an-dr/transparent-agent) standard; the `transparent-agent` skill teaches it.

In a workspace that has a `CLAUDE.md`, Claude Code reads that file instead; add the line `@AGENTS.md` to it.

Requires VS Code 1.100 or newer (Node 22+) and works on Windows, macOS, and Linux, including WSL, SSH, and dev containers. To give the skills to every AI tool on the computer instead, install the [desktop app](#desktop-app).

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
- **Sidebar**: A source-control panel behind its own **Commits** icon in the Activity Bar, built from the graph tab's own widgets. Top to bottom: the repository selector with submodules, and under it, or beside it in a wide sidebar, the status pill of the graph tab, whose reviews and AI agent progress open in that tab; the checked-out branch with its ahead/behind counts and fetch, pull, and push buttons; the current commit's short hash, title, author, and date; the changes tree with stage, unstage, discard, in a box of its own; and the commit form at the bottom, a title and a description (Ctrl+Enter commits, amend fills in the last message). Branches and the graph stay in the editor tab, which a title-bar button opens, and a badge on the icon counts uncommitted changes
- **Status bar**: Like VS Code's Git items, the repository (click to switch), the branch or a detached HEAD's commit with the working-tree indicator (click to check out or create a branch)
- **Multi-repo**: Work with multiple repositories in one workspace

## Desktop app

The same graph, Git actions, AI support, and settings run outside VS Code as [Commits](https://github.com/an-dr/commits), a standalone desktop app for Windows and Linux built from the same core. Download it from the [latest release](https://github.com/an-dr/commits/releases/latest). A `settings.json` entry copies between the two unchanged, except `commits.timeFormat`.

## Configuration

Settings shared with the Commits desktop app are named `commits.<name>`, and settings only this extension reads `commits.vsc.<name>` (with legacy `commits-vsc.<name>` read fallback), so an entry copies between VS Code's `settings.json` and the app's unchanged. The main ones:

| Setting                              | Default         | Description                                                                     |
| ------------------------------------ | --------------- | ------------------------------------------------------------------------------- |
| `commits.dateType`                   | `"Author Date"` | `"Author Date"` or `"Commit Date"`                                              |
| `commits.fetchAvatars`               | `true`          | Fetch author pictures online ([what is sent](../../docs/user-guide/network.md)) |
| `commits.graphColours`               | 5 defaults      | Colors for graph lines                                                          |
| `commits.graphStyle`                 | `"rounded"`     | `"rounded"` or `"angular"`                                                      |
| `commits.initialLoadCommits`         | `300`           | Commits to load on open                                                         |
| `commits.loadMoreCommits`            | `100`           | Commits to load on demand                                                       |
| `commits.vsc.maxDepthOfRepoSearch`   | `0`             | Folder depth for repo search                                                    |
| `commits.showCurrentBranchByDefault` | `false`         | Show only current branch on open                                                |
| `commits.vsc.showStatusBarItem`      | `true`          | Show status bar button                                                          |
| `commits.timeFormat`                 | `"system"`      | `"system"`, `"12h"`, or `"24h"` in the date column                              |
| `commits.vsc.statusBarIconOnly`      | `true`          | Hide the repository and branch names; keep icons                                |
| `commits.showUncommittedChanges`     | `true`          | Show uncommitted changes node                                                   |

## Installation

Each `vscode-v<version>` release of [an-dr/commits](https://github.com/an-dr/commits/releases) carries the extension as `commits-<version>.vsix`; install it with **Extensions: Install from VSIX...** or `code --install-extension commits-<version>.vsix`.

To build and install it from a checkout, run from the repository root:

```sh
cargo xtask install-vscode
```

## Development

The view and its protocol come from the shared packages in this repository's [`packages/`](../../packages) folder, which the desktop app uses too. The extension takes them by path, so building it needs no other checkout. The Git logic and the review storage are the Rust crate in [`crates/core`](../../crates/README.md), compiled to WebAssembly, so Rust is needed too:

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run compile
npm test
```

Open the graph with **Commits: View Git Graph** from the Command Palette. The **Commits** icon in the Activity Bar opens the sidebar.

## Credits

Commits is built on [neo-git-graph](https://github.com/asispts/neo-git-graph) by asispts; [NOTICE.md](NOTICE.md) names the exact revision.

## License

MIT — see [LICENSE](LICENSE).
