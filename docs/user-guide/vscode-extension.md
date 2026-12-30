# VS Code extension

What the extension adds around the graph. Requires VS Code 1.100 or newer (Node 22+). The graph itself, [commit details](commit-details.md), and reviews are the same as in the desktop app. To install it, see [its README](../../apps/vscode/README.md#installation).

## Where to find it

- **Graph tab**: **Commits: View Git Graph** in the Command Palette, or the Commits button in the title of the Source Control view.
- **Sidebar**: the Commits icon in the Activity Bar. It holds what a commit needs: repository, current branch with fetch, pull, and push, changes, and the commit form. A badge counts changed files.
- **Status bar**: the repository and the branch. Click the first to change the repository in every Commits view, the second to check out or create a branch.

## Repositories

The extension lists the repositories of the open workspace folders and their submodules. If a repository lies deeper in a folder, raise `commits.vsc.maxDepthOfRepoSearch`. **Commits: Add Git Repository…** adds one from elsewhere until the window closes.

## Blame beside the line

Off at first. With `commits.vsc.blame.inlineMessageEnabled`, the line with the cursor shows who changed it last and when. The other `commits.vsc.blame.*` settings change the text, the delay, and what counts as a change. Files over 16,384 lines are left out unless you raise `commits.vsc.blame.maxLineCount`.

## Commands

| Command                                                         | Does                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| View Git Graph                                                  | Opens the graph tab                                                            |
| Add Git Repository…, Remove Git Repository…                     | Change the list of repositories                                                |
| Fetch from Remote(s), Pull Current Branch, Push Current Branch  | Run on the selected repository                                                 |
| Clear Avatar Cache                                              | Deletes the stored author pictures                                             |
| Add AI Support to Workspace…, Remove AI Support from Workspace… | Set up AI agents, as in the [AI use cases](../developer-guide/use-cases/ai.md) |
| Get Version Information                                         | Shows the version                                                              |

## Settings

Search for `commits` in VS Code's settings; each one is described there. The names are shared with the desktop app, as the [settings reference](reference/settings.md) explains.

## When something does not work

Set `commits.vsc.logLevel` to `Debug` and open the Commits channel in the Output view.
