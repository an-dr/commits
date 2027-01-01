# Changelog

## [Unreleased]

### Fixed

- The extension no longer fails to activate when the last active repository was deleted before VS Code opened

## [6.0.0] - 2026-12-31

### Changed

- **Breaking:** minimum VS Code version is now `1.100.0` (Node 22+) to match `@bones-engine/lib-ai`.
- Replaced the per-platform native `bones-ai` CLI executables with the portable WebAssembly package `@bones-engine/lib-ai` (`1.0.0`), enabling workspace AI setup on macOS and Linux ARM64 alongside Windows and Linux x64 with zero native binaries in the `.vsix`.
- `commits.vsc.dateType` and `commits.vsc.showUncommittedChanges` are now `commits.dateType` and `commits.showUncommittedChanges`, because the desktop app has them too; values under the old names are still read
- Review files are read and written only inside the repository: a `.commits` folder that is a link to another place is refused
- The diff panel no longer loads the text of an uncommitted file over 4 MB
- At most eight Git commands run at the same time, in all views together

### Fixed

- A wrong value of `commits.dateType`, `commits.showUncommittedChanges`, `commits.initialLoadCommits`, or `commits.loadMoreCommits` counts as the default
- Installing or removing the Commits AI instructions leaves an `AGENTS.md` alone that is not UTF-8
- A commit with control characters in its subject or its author no longer breaks the graph or its details
- **Continue** and **Abort** are no longer offered for patches that `git am` is applying; they are not a rebase
- An author whose email address has capital letters gets their own Gravatar picture
- Installing or removing the Commits AI instructions leaves `AGENTS.md` alone, and says why, when the end of the section is missing
- The status bar and the badge of the sidebar count a file with a conflict once
- A review file that cannot be read no longer hides the other reviews
- The settings `commits.commitPanel.autoTabHeight` and `commits.experimental.newGraphVisual` take effect
- The diff panel shows Git's own diff when an external diff tool is configured with `diff.external`
- The details of a repository's first commit no longer show an empty parent
- Staging files and reading the working tree stop after a time limit instead of waiting for a hung Git
- A merge commit that changes nothing, such as one made with `git merge -s ours`, no longer lists the changes of the merged branch
- Fetch reads all remotes, not only the default one
- Updating submodules and cleaning up branches can ask for a password
- Other open Commits views refresh after a branch is pulled, a remote branch is deleted, or submodules are updated
- Every Git action stops after a time limit instead of waiting for a hung Git
- Opening two files or comparisons quickly no longer shows the diff of the first one under the second
- The diff panel says that a file is binary instead of showing its bytes as text
- File names with accents, quotes, or tabs are shown as they are, not as Git escapes them
- Applying patches with `git am` is no longer shown as a rebase
- The default branch of a remote no longer appears twice in the list of branches
- Loading the graph, commits, and diffs stops after a time limit instead of waiting for a hung Git

## [5.1.0] - 2026-12-21

### Added

- The AI part of the status pill shows when Commits AI instructions (`transparent-agent` and `.commits` reviews) are missing or outdated in the open repository's `AGENTS.md`, and offers right-click actions to install, update, or uninstall them according to the repository's state
- Right-clicking the status part of the status pill opens a context menu with **Refresh** to reload the repository's state, and right-clicking the reviews part offers **Show all reviews…** and **Remove all reviews…** (with a confirmation warning)
- The plan in the Transparent Agent progress view scrolls within a fixed height and has a **Follow current** toggle button that keeps the current step in view until you scroll the list by hand
- The Transparent Agent progress view supports finished work, multi-condition `doneWhen` lists, dated and attributed decisions, optional step status badges on unfinished steps, and structured `flow` and `progress` extension items

### Changed

- Added and deleted files in Split diff view render in one full-width pane instead of showing an empty half for the missing side

### Fixed

- Discarding changes on a submodule entry restores the submodule to the commit recorded by the parent repository, and refuses with a clear message if the submodule has uncommitted work of its own
- Untracked files show their contents as added lines in the diff panel instead of "This file has no contents to show"
- Next and previous change navigation buttons in the diff panel scroll to each changed block and keep the counter in sync, in both Unified and Split modes
- Polling `.transparent-agent` instead of watching it with `createFileSystemWatcher` prevents Windows from holding a directory lock (`EBUSY`) when deleting `.transparent-agent`
- Repository file watching now resolves external Git metadata directories for submodules and linked worktrees (`gitdir:` and `commondir`), uses `RelativePattern`, and watches `packed-refs` and in-progress operation markers so external Git updates reliably refresh the extension

## [5.0.0] - 2026-12-18

### Added

- In the unified and side-by-side diff, the words that differ inside a changed line are marked, in the Commits tab and the review view
- **Commits: Add AI Support to Workspace...** copies skills for AI coding tools into the workspace's `.ai/skills/` and lists them in its `AGENTS.md`, which also asks an agent to report its progress, so that any agent that opens the workspace can work with Commits and its code reviews. Run it again to update them; **Remove AI Support from Workspace...** takes them out. Nothing outside the workspace changes. Windows (x64, ARM64) and Linux (x64)
- The status bar and the main bar of the Commits tab show what an AI agent reports about its work in the active repository, by the [Transparent Agent](https://github.com/an-dr/transparent-agent) standard: in the main bar a star, blue while the agent works and amber when it has a question or a problem. A click opens the progress view over the graph, with what is done, what happens now, and what comes next

### Changed

- The Diff column sizes follow code review guidance: S up to 100 changed lines, M up to 400, L up to 1000, XL above, instead of 20, 100, and 400. See [Commit sizes](https://github.com/an-dr/commits#commit-sizes)
- The commits show as soon as Git lists them; the Diff column fills in right after, for the rows in sight. The graph no longer waits for the remote to answer either
- A commit opens as soon as Git has its message and its list of files; the changed lines follow. Counting them took longer than the rest, above all in a partial clone, where Git downloads the files first
- Reviews are in `.commits/reviews/` of the repository instead of `.tmp-code-review/reviews/`. Commits moves the existing ones when it opens the repository; an older version does not find them afterwards. Nothing in the folder is committed.
- One pill beside the repository selector shows running Git work, the reviews of the repository, and AI agents. Refresh moved to a right-click on its first part. The reviews part shows how many comments are unresolved, and a click lists the open reviews. The filter box stays in the middle of the bar
- All reviews, open and closed, are in a window over the graph or the open review, instead of on a page of their own. Deleting one asks on the button itself: it turns into **Confirm** until it loses the focus. **Reviews** in the header of an open review shows the menu of open reviews, to go from one to another
- The sidebar shows the same pill under its repository selector, or beside it when the sidebar is wide. A click on a review, on all reviews, or on the star opens it in the Commits tab
- A review opens in the Commits tab in place of the graph, with a **Back** button, instead of in an editor tab of its own. It stays open, with any half-typed comment, while you look at other editors
- The guide for coding agents in the review folder tells them to resolve each comment themselves as soon as they fixed it, and to check that before reporting the work as done

### Fixed

- A partial clone (`git clone --filter=blob:none`) of a large repository shows its commits. Counting their changed lines made Git download the files of each one. A commit whose files are not on the computer shows empty bars in the Diff column; a press on them downloads the files of the commits in sight and one screen below, and counts their lines
- When Git cannot list the commits, the view says why and offers to try again, instead of showing an empty graph
- A review no longer reads from the wrong repository after another one is selected
- A renamed file is one row in the uncommitted changes, also when it is edited, instead of a deleted and an untracked file or a renamed and a modified one. Staging, unstaging, discarding, and the diff act on the whole rename

## [4.4.0] - 2026-12-15

### Added

- Settings for the Diff column's size indicator: `commits.repository.commits.diffSize.smallToMedium`, `.mediumToLarge`, and `.largeToXl` set the changed-line counts above which a commit moves from S to M, M to L, and L to XL (20, 100, and 400 by default)

### Changed

- Internal refactoring of the shared packages, with small visible effects: the column chooser saves to the `commits.repository.commits.columnVisibility` setting, the commit table and the branch panel offer the same branch menu, and the unused `commits.dateFormat` setting is gone

## [4.3.0] - 2026-12-15

### Added

- Right-aligned per-commit **Diff** indicator in the commit table (defaulting to a 4-bar `S` / `M` / `L` / `XL` size icon, configurable to exact `+N -M` numbers via `commits.repository.commits.diffDisplay`), plus a right-click context menu on the graph table header to toggle optional columns (**Diff**, **Dev**, **ID**)

### Changed

- Made selected commits stand out across the commit table with a left accent rail, framed row tint, and highlighted hash pill
- Made clickable hash copy pills in the graph **ID** column the default behavior and removed the `commits.experimental.hashPills` setting
- Unified panel tab bars across the main window and Review sidebar into a shared icon-and-label tab component that collapses to icons when narrow, adding icons to the main window's **Files** and **Details** / **Commit** tabs
- Graduated the graph node stroke halo, row hover transitions, and tabular date numerals from `commits.experimental.newGraphVisual` into the default graph view, keeping refined compact pill-shaped branch and tag badges in the experiment
- Graduated code reviews (and the shared expandable file diff) out of experimental settings so they are always enabled and removed the `commits.experimental.reviews` setting
- Added 3-state pinned / auto-hide / hidden cycling (with edge-hover slide-out) to both the left Branches panel and right Files/Details panel, matching the Review sidebar
- Aligned the main window's diff panel header and typography with the Review diff, adding shared text zoom and line-wrap controls
- Switched added, deleted, and modified/changed indicators across the UI and file diffs (`+N` / `-M`, file statuses, reviewed checkmarks, and side-by-side diff rows) to the Commits branch palette (sage-teal green-ish, magenta, and gold) and removed the redundant count badge from the Review **Changed** tab

### Fixed

- Fixed Review sidebar file icons being covered by a permanent square toggle; files now show their normal icon by default, swap to an unchecked circle on hover, and show a checked circle once marked reviewed
- Aligned the top spacing of the **Files** and **Details** / **Commit** cards in tabbed panel mode so both start at the same offset below the tab bar
- Fixed commit graph dots drifting vertically out of alignment with commit rows by averaging non-outlier row pitches across all visible rows, re-syncing the graph on vertical row changes, and sizing hash pills to fit compact densities

## [4.2.0] - 2026-12-14

### Added

- Experimental code reviews, behind the `commits.experimental.reviews` setting: review a branch, a commit, or the changes between two commits in an editor tab with line and file comments, a verdict, and export; a **Reviews** list, review chips in the graph and branch panel, and follow-up reviews that carry open comments over when a branch moves on; a review is kept only while it has comments, and its diff can wrap lines and change its text size; with the setting on, the file diff panel uses the same shared diff, whose folded lines expand in place

## [4.1.0] - 2026-12-14

### Added

- Right-click context menu on the **Local** branches section header with **Clean up branches…**, **New Branch…**, **Fetch & Prune**, and **Expand/Collapse All Folders**
- Configurable **Clean Working Tree…** modal in the uncommitted-changes card with remembered options to stash (with an optional message), revert tracked files, clean untracked files, and reset submodules
- Experimental `commits.experimental.hashPills` setting to render graph `ID` hashes as borderless clickable copy pills

### Changed

- Moved Reset to HEAD out of the top toolbar into the uncommitted-changes card as **Clean Working Tree…**
- Merged Refresh into the clickable activity status indicator beside the repository selector
- Tightened the **Dev** and **ID** columns, left-aligned **Dev**, capped the commit-message card to 50% height in Stacked Card mode, and adapted graph indentation with lane compression and width cap fade
- Renamed VS Code-only settings from `commits-vsc.*` to `commits.vsc.*` with legacy `commits-vsc.*` read fallback

### Fixed

- Restored visibility of the uncommitted-changes and HEAD ring node when `commits.experimental.newGraphVisual` is enabled
- Displayed folder names consistently in the repository selector for Windows backslash paths

## [4.0.1] - 2026-12-13

### Fixed

- On Linux with fractional display scaling, the toolbar no longer folds every button and the filter box into the More menu while there is room for them

### Changed

- The extension page shows a screenshot of the graph instead of the icon, and no longer claims dev container support

## [4.0.0] - 2026-12-13

### Breaking

- English only: the Simplified and Traditional Chinese translations are removed
- The extension is published as `an-dr.commits`, named Commits – Git Graph, and replaces `an-dr.an-dr-com-mit-s`; settings, commands, and views are not carried over
- Settings shared with the Commits desktop app are named `commits.<name>`, and settings only the extension reads `commits-vsc.<name>`, so a settings entry copies between the two unchanged; the `an-dr-com-mit-s.<name>` and `an-dr-commits.<name>` settings are no longer read
- Commands and views are named `commits.<name>` instead of `an-dr-com-mit-s.<name>`
- `commits.fetchAvatars` and `commits-vsc.statusBarIconOnly` default to on, as in the desktop app
- Workspace state saved by versions before 3.0.0 is no longer read

### Added

- `commits.commitPanel.autoTabHeight` and `commits.experimental.newGraphVisual`, declared so the extension's settings match the desktop app's catalog

### Fixed

- The packaged extension includes its Activity Bar icon
- A remembered repository whose folder was deleted no longer stops the repository list and the status bar from updating
- The sidebar no longer switches between two repositories forever when the open file belongs to a different repository than the first one listed

### Changed

- Double-clicking a commit opens the files panel on it instead of unfolding the row; the unfolded view and the autoCenterCommitDetailsView setting are gone
- The extension is named an-dr: Commits, without (MIT), uses the Commits app logo, and shows a simplified one-colour version of it in the Activity Bar, the sidebar title bar and the graph tab; the tabIconColourTheme setting is gone
- The Commits sidebar has its own icon in the Activity Bar instead of sitting in the Source Control sidebar
- The sidebar shows the branch with ahead/behind counts, the current commit, the changes in a box of their own, and the commit form at the bottom; branches and the graph moved out to the editor tab
- The commit form takes a title and a description, Commit waits for a title, and amend fills in the last commit's message
- The graph tab's toolbar has separate Fetch and Pull buttons, ordered Fetch, Pull, Push, Refresh, and the filter box shrinks instead of sliding under them
- The status bar shows the repository, the branch or detached commit, and the ahead/behind counts like VS Code's Git items; clicking them switches repository, checks out a branch, or pulls then pushes

### Added

- A source-control sidebar in place of the copy of the graph, made of the graph tab's widgets: repository selector with submodules, the checked-out branch and commit, and staging and committing changes
- An open-the-graph button in the sidebar's title bar
- A badge on the Activity Bar icon counting uncommitted changes
- The graph tab's files panel ends in a details area that follows the selection: one commit with its Markdown message, which can be folded, two commits and how they relate, or a summary of many; a details window opens from it or by clicking a commit's circle
- The commit form, in the graph tab and the sidebar, shows who the commit will be recorded as, and a window sets the author for this repository, for all repositories, or for the next commit only

### Fixed

- Fetch, pull, push, and submodule update work when VS Code was started with a Git wrapper's environment

## [3.0.0] - 2026-07-30

The MIT-licensed rebuild of **an-dr: Commits**, derived solely from
[neo-git-graph](https://github.com/asispts/neo-git-graph). It carries the
version forward past the 2.x series it replaces, so upgrading is never a
downgrade.

While the transition is in progress this ships under the temporary
`an-dr-com-mit-s` identity and installs **alongside** an-dr-commits 2.x, with
its own commands, settings, and stored state. Nothing is shared, and removing
it leaves the 2.x extension untouched.

### Added

- The full nine-command public surface: view, add/remove repository, fetch,
  pull, push, version, open file, and clear avatar cache
- Git credential prompts, so authenticated fetch, pull, and push ask for
  credentials instead of hanging without a terminal
- Inline blame for the active line, with message format, hover detail, author
  alias, whitespace and move/copy detection, delay, and file-size limit
- Author avatars with procedural patterns and coloured initials, in
  configurable shape and size
- File-type icons in the commit file tree
- A shared repository status feeding the status bar

### Changed

- The extension is named an-dr: Commits, without (MIT), uses the Commits app logo, and shows a simplified one-colour version of it in the Activity Bar, the sidebar title bar and the graph tab; the tabIconColourTheme setting is gone
- Workspace state is stored under versioned keys and never writes the keys
  2.x uses, so rolling back to 2.x keeps its stored state intact

### Not yet ported

Present in 2.x, absent here: the Activity Bar sidebar, the changes and files
panels, full-diff view modes, and 29 of the 34 retained settings.

## [0.5.0] - 2026-07-24

### Added

- Git Graph button in the Source Control view title
- Centralized logging with a dedicated "Git Graph" output channel

### Changed

- The extension is named an-dr: Commits, without (MIT), uses the Commits app logo, and shows a simplified one-colour version of it in the Activity Bar, the sidebar title bar and the graph tab; the tabIconColourTheme setting is gone
- Optimize extension initialization logic
- Replace the "Locate HEAD" button with a highlighted HEAD commit row in the graph
- Status bar: add icons for the active and watching states
- Simplify localization to use English-string keys extracted with @vscode/l10n-dev

### Fixed

- Native browser context menu appearing over the graph in browser-based VS Code (vscode.dev / Codespaces)
- Header layout quirks around the refresh button

## [0.4.0] - 2026-04-10

### Added

- Full internationalization (i18n) support with multiple languages
- Language support: English (default), Simplified Chinese (简体中文), Traditional Chinese (繁體中文)

### Fixed

- Escape HTML in git output before rendering

## [0.3.0] - 2026-03-26

### Added

- Introduce gitClient based on simple-git
- Added a button to locate HEAD in the graph

### Changed

- The extension is named an-dr: Commits, without (MIT), uses the Commits app logo, and shows a simplified one-colour version of it in the Activity Bar, the sidebar title bar and the graph tab; the tabIconColourTheme setting is gone
- Extract webview bridge
- Extract webview lifecycle

## [0.2.0] - 2026-03-17

### Added

- Add initial test suite and CI configuration

### Fixed

- Remove information message

## [0.1.1] - 2026-02-23

### Changed

- The extension is named an-dr: Commits, without (MIT), uses the Commits app logo, and shows a simplified one-colour version of it in the Activity Bar, the sidebar title bar and the graph tab; the tabIconColourTheme setting is gone
- Migrate build system to esbuild and upgrade dependencies
- Add oxlint linter and oxfmt formatter

## [0.1.0] - 2026-02-18

Initial release

[Unreleased]: https://github.com/an-dr/commits/compare/vscode-v6.0.0...HEAD
[6.0.0]: https://github.com/an-dr/commits/releases/tag/vscode-v6.0.0
[5.1.0]: https://github.com/an-dr/commits/releases/tag/vscode-v5.1.0
[5.0.0]: https://github.com/an-dr/commits/releases/tag/vscode-v5.0.0
[4.4.0]: https://github.com/an-dr/commits/releases/tag/vscode-v4.4.0
[4.3.0]: https://github.com/an-dr/commits/releases/tag/vscode-v4.3.0
[4.2.0]: https://github.com/an-dr/commits/releases/tag/vscode-v4.2.0
[4.1.0]: https://github.com/an-dr/commits/releases/tag/vscode-v4.1.0
[4.0.1]: https://github.com/an-dr/commits/releases/tag/vscode-v4.0.1
[4.0.0]: https://github.com/an-dr/commits/releases/tag/vscode-v4.0.0
[0.5.0]: https://github.com/asispts/neo-git-graph/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/asispts/neo-git-graph/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/asispts/neo-git-graph/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/asispts/neo-git-graph/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/asispts/neo-git-graph/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/asispts/neo-git-graph/releases/tag/v0.1.0
