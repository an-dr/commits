# Changelog

All notable changes to Commits are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Versions before 1.8.0, except 1.0.0, were never tagged, so their headings have no comparison link.

## [Unreleased]

### Changed

- The progress view heads the choices an agent made without asking "Agent decisions" instead of "Decided on its own".

## [4.0.0] - 2026-12-31

### Added

- The desktop app has two settings that only the VS Code extension had: the date shown for a commit (`commits.dateType`) and the uncommitted changes row (`commits.showUncommittedChanges`).

### Changed

- Transitioned the desktop app and native crates from the vendored `bones` 6.3.0 submodule to published `bones` 7 crates (`bones-engine 7.0.0`, `bones-engine-messages 4.0.0`, `bones-engine-lib-deployment 1.0.0`, `bones-engine-lib-ai 1.0.0`), and split `commits-launcher` into its own `apps/commits/launcher` package.
- Review files are read and written only inside the repository: a `.commits` folder that is a link to another place is refused.

### Fixed

- The desktop app remembers the columns chosen in the graph.
- A setting whose value is not one of its options falls back to its default.
- A commit limit below 1, or one that is not a whole number, falls back to its default instead of leaving the graph loading.
- A commit with control characters in its subject or its author no longer breaks the graph or its details.
- **Continue** and **Abort** are no longer offered for patches that `git am` is applying; they are not a rebase.
- The desktop app shows the merge, rebase, cherry-pick, or revert that is in progress, with **Continue** and **Abort**, and how far a rebase got.
- The desktop app lists the files of a merge commit, compared with its first parent.
- **Continue** and **Abort** are refused when another operation has started since the page showed them.
- A commit is no longer stopped after 30 seconds while a hook is running; local actions now have 10 minutes.
- **Continue** keeps the message Git prepared instead of asking for it in the credentials dialog.
- The graph loads as many commits as you ask for; it stopped at 2,000 before.
- Tags are compared with the default push remote, as pushes are.
- The diff panel says that a file is binary instead of showing nothing.
- File names with accents, quotes, or tabs are shown as they are, not as Git escapes them.
- The diff of a new file with Windows line endings has no stray characters at the line ends.
- The uncommitted changes row counts every untracked file, as the list of changes does, and is hidden when the checked-out commit is not in the branches shown.

## [3.1.0] - 2026-12-21

### Added

- The AI part of the status pill shows when Commits AI instructions (`transparent-agent` and `.commits` reviews) are missing or outdated in the open repository's `AGENTS.md`, and offers right-click actions to install, update, or uninstall them according to the repository's state.
- Right-clicking the status part of the status pill opens a context menu with **Refresh** to reload the repository's state, and right-clicking the reviews part offers **Show all reviews…** and **Remove all reviews…** (with a confirmation warning).
- The plan in the Transparent Agent progress view scrolls within a fixed height and has a **Follow current** toggle button that keeps the current step in view until you scroll the list by hand.
- The Transparent Agent progress view supports finished work, multi-condition `doneWhen` lists, dated and attributed decisions, optional step status badges on unfinished steps, and structured `flow` and `progress` extension items.

### Changed

- Added and deleted files in Split diff view render in one full-width pane instead of showing an empty half for the missing side.

### Fixed

- Discarding changes on a submodule entry restores the submodule to the commit recorded by the parent repository, and refuses with a clear message if the submodule has uncommitted work of its own.
- Untracked files show their contents as added lines in the diff panel instead of "This file has no contents to show".
- Next and previous change navigation buttons in the diff panel scroll to each changed block and keep the counter in sync, in both Unified and Split modes.

## [3.0.0] - 2026-12-18

### Added

- In the unified and side-by-side diff, the words that differ inside a changed line are marked, in the main window and the review view. See [changed words](docs/user-guide/commit-details.md#changed-words).
- AI skills as part of the installation: the Install window offers to teach Claude Code, Codex, GitHub Copilot CLI, DeepSeek Harness, and Antigravity to fix the comments of a code review, to write a review, and to show a branch or commit in Commits. An updated Commits updates the skills it installed and keeps the ones you edited. Each tool's own instructions file, such as `CLAUDE.md`, gets a section that asks it to report its progress; it goes when you remove the skills. The skills are [agent plugins](assets/agent-plugins/README.md), which can also be installed by hand.
- A star in the main bar shows how far an AI agent is in its plan for the open repository: blue while it works, amber when it has a question or a problem. A click opens the progress view over the graph: the task, the questions, what is done, what happens now, what comes next, what the agent decided on its own, and what its workflow adds. Any agent can report this way, by the [Transparent Agent](vendor/transparent-agent/README.md) standard.

### Changed

- The Diff column sizes follow code review guidance: S up to 100 changed lines, M up to 400, L up to 1000, XL above, instead of 20, 100, and 400. See [Commit sizes](README.md#commit-sizes).
- The commits show as soon as Git lists them; the Diff column fills in right after, for the rows in sight. Opening a repository no longer waits for the remote to answer either, and the reads it needs run at the same time
- A commit opens as soon as Git has its message and its list of files; the changed lines follow. Counting them took longer than the rest, above all in a partial clone, where Git downloads the files first
- Reviews are in `.commits/reviews/` of the repository instead of `.tmp-code-review/reviews/`. Commits moves the existing ones when it opens the repository; an older version does not find them afterwards. Nothing in the folder is committed.
- **Help → Install…** opens a window that asks what to install: Commits, its entry in the application list and the folder menu, and the AI skills. In an installed Commits, **Help → Installation…** opens the same window to change them or to check the skills for problems; it replaces **Register with system** and **Unregister from system**.
- One pill beside the repository selector shows the state of the repository, its reviews, and AI agents. The state is an icon with a number, coloured by severity, instead of a word; its name is in the tooltip. Refresh moved to a right-click on it. The reviews part shows how many comments are unresolved, and a click lists the open reviews. The filter box stays in the middle of the bar.
- All reviews, open and closed, are in a window over the graph or the open review, instead of on a page of their own. Deleting one asks on the button itself: it turns into **Confirm** until it loses the focus. **Reviews** in the header of an open review shows the menu of open reviews, to go from one to another.
- The guide for coding agents in the review folder tells them to resolve each comment themselves as soon as they fixed it, and to check that before reporting the work as done.

### Fixed

- A partial clone (`git clone --filter=blob:none`) of a large repository shows its commits. Counting their changed lines made Git download the files of each one, until the app gave up and showed an empty graph. A commit whose files are not on the computer shows empty bars in the Diff column; a press on them downloads the files of the commits in sight and one screen below, and counts their lines
- When Git cannot list the commits, the view says why and offers to try again, instead of showing an empty graph
- A renamed file is one row in the uncommitted changes, also when it is edited, instead of a deleted and an untracked file or a renamed and a modified one. Staging, unstaging, discarding, and the diff act on the whole rename.

## [2.6.0] - 2026-12-15

### Added

- Settings for the Diff column's size indicator: `repository.commits.diffSize.smallToMedium`, `repository.commits.diffSize.mediumToLarge`, and `repository.commits.diffSize.largeToXl` set the changed-line counts above which a commit moves from S to M, M to L, and L to XL (20, 100, and 400 by default).

### Changed

- Internal refactoring of the shared packages, with small visible effects: the column chooser saves to the `repository.commits.columnVisibility` setting, the commit table and the branch panel offer the same branch menu, and the unused `dateFormat` setting is gone (a saved value is ignored).

## [2.5.0] - 2026-12-15

### Added

- Scrollable **Changelog** window under **Help → Changelog**, rendered from `CHANGELOG.md` with a left-hand version table of contents, scroll-spy, and colour-coded category badges.
- **Help → VS Code Extension** link to the [Commits – Git Graph](https://marketplace.visualstudio.com/items?itemName=an-dr.commits) Visual Studio Marketplace listing.
- Right-aligned per-commit **Diff** indicator in the commit table (defaulting to a 4-bar `S` / `M` / `L` / `XL` size icon with exact `+N -M` tooltips, configurable to exact numbers via `commits.repository.commits.diffDisplay`), plus a right-click context menu on the graph table header to toggle optional columns (**Diff**, **Dev**, **ID**; **Graph** stays always visible).

### Changed

- Made selected commits stand out across the commit table with a left accent rail, framed row tint, and highlighted hash pill.
- Moved the standalone update feed setting out of **Appearance** into its own **Updates** settings section, renamed it to **Custom update source URL**, and fixed its placeholder and description to reflect the default GitHub release feed.
- Made clickable hash copy pills in the graph **ID** column the default behavior and removed the `commits.experimental.hashPills` setting.
- Unified panel tab bars across the main window and Review sidebar into a shared icon-and-label tab component that automatically collapses to icons when space is tight, adding icons to the main window's **Files** and **Details** / **Commit** tabs.
- Graduated the graph node stroke halo, row hover transitions, and tabular date numerals from `commits.experimental.newGraphVisual` into the default graph view, keeping compact pill-shaped branch and tag badges in the experiment with tighter, more space-effective proportions.
- Graduated code reviews (and the shared expandable file diff) out of experimental settings so they are always enabled, removed the `commits.experimental.reviews` setting, and added open/close slide-and-fade animations to the desktop Review view.
- Added 3-state pinned / auto-hide / hidden cycling (with edge-hover slide-out) to both the left Branches panel and right Files/Details panel, matching the Review sidebar.
- Aligned the main window's diff panel header and typography with the Review diff, adding shared text zoom (`-` / `+`) and line-wrap controls.
- Switched added, deleted, and modified/changed indicators across the UI and file diffs (`+N` / `-M` counters, file statuses, reviewed checkmarks, and side-by-side diff rows) to the Commits branch palette: sage-teal green-ish for additions, magenta for deletions, and gold for changes; removed the redundant count badge from the Review sidebar's **Changed** tab.

### Fixed

- Fixed Review sidebar file icons being covered by a permanent square toggle; files now show their normal icon by default, swap to an unchecked circle on hover, and show a checked circle once marked reviewed.
- Aligned the top spacing of the **Files** and **Details** / **Commit** cards in tabbed panel mode so both start at the same offset below the tab bar.
- Fixed commit graph dots drifting vertically out of alignment with commit rows by averaging non-outlier row pitches across all visible rows, re-syncing the graph when vertical row metrics change (such as live density or style changes), and sizing hash pills to fit compact densities.

## [2.4.0] - 2026-12-14

### Added

- Experimental code reviews, behind the `experimental.reviews` setting: review a branch, a commit, or the changes between two commits in a Review view with line and file comments (unchanged files included), a verdict, and Markdown or agent to-do export. A **Reviews** toolbar list keeps several reviews, chips mark reviewed branches and commits, and hovering a chip highlights the commits it covers. A branch that moves on gets a follow-up review that carries open comments over, and a merged or deleted branch closes its review. Reviews are stored in `.tmp-code-review` and never committed, from the first comment to the last, with a guide there for agents that work through a review. The Review view's diff can wrap lines and change its text size. While the setting is on, the main window's file diff uses the same shared diff, whose folded lines expand in place.

## [2.3.0] - 2026-12-14

### Added

- Right-click context menu on the **Local** branches section header with **Clean up branches…** (fetch & prune, delete `[gone]` branches with optional force-delete, delete merged branches), **New Branch…**, **Fetch & Prune**, and **Expand/Collapse All Folders**.
- Configurable **Clean Working Tree…** dialog inside the uncommitted-changes files card with remembered options to stash changes (with an optional message), revert tracked files, clean untracked files, and reset submodules.
- Experimental `commits.experimental.hashPills` setting to render commit hashes in the graph ID column as clickable copy pills matching Commit Details.

### Changed

- Moved the former top-bar Reset to HEAD action into the uncommitted-changes files widget as **Clean Working Tree…**.
- Merged the toolbar Refresh action into the clickable activity status indicator beside the repository selector, swapping to a refresh icon on hover with a tooltip hint.
- Tightened the **Dev** and **ID** commit table columns to minimal widths across all display modes and left-aligned the **Dev** column.
- Capped the commit-message card to 50% of the panel height in Stacked Card mode so long commit messages scroll inside the card without pushing the file list off-screen.
- Adapted commit graph indentation per row with adaptive lane compression and a width cap fade mask so commit messages remain readable even with many concurrent branches.
- Renamed VS Code-only settings from `commits-vsc.*` to `commits.vsc.*` (with legacy `commits-vsc.*` read fallback and automatic migration).
- Applied and persisted standalone settings automatically on change without a Save button, matching VS Code's settings editor.

### Fixed

- Restored visibility of the uncommitted-changes and HEAD ring node when the experimental New Graph Visual setting is enabled.
- Displayed folder names consistently in the repository selector for Windows backslash paths instead of showing the full path.

## [2.2.1] - 2026-12-13

### Fixed

- The repository dropdown lists the open repository's submodules again, nested under their parent, as it did before 2.2.0.
- On Linux with fractional display scaling, the toolbar no longer folds every button and the filter box into the More menu while there is room for them.

### Removed

- The `commits-vsc.tabIconColourTheme` setting, which the VS Code extension no longer reads.

## [2.2.0] - 2026-12-13

### Changed

- Replaced the TypeScript WebAssembly extension (`commits.wasm`) with a native Rust bones module (`CommitsModule`) that runs Git, watcher, health, and repository operations on background worker threads.
- Served `page.html` directly through bones `PanelSource::Html` instead of a local TCP server and splash screen.
- On Linux, drags across the graph, lists, and window chrome no longer select text, so the window behaves like an app rather than a page. Commit titles, messages, hashes, authors, diffs, and input fields stay selectable.

### Removed

- Dropped the StarlingMonkey/Wizer WebAssembly build toolchain, the `bones-kernel` `wasm` feature, and the `ipc/` host-guest wire protocol.

### Fixed

- On Linux, the frameless window can be moved by dragging its title bar.
- On Linux, the theme's canvas colour, not black, now fills the gap while the page catches up with a window resize.
- Resolved slow WASM startup timeouts (BUG-002), UI-thread freezes on large repository loads (BUG-003), the local TCP page server workaround (BUG-005), and broken web-panel reload behavior (BUG-009).

## [2.1.0] - 2026-12-12

### Added

- A themed custom desktop title bar for standalone controls (app menu, external tool launcher, settings, and update notice).
- A Default Branch shortcut row in the branch panel with a toggle to target the default remote.
- Local vs. remote status indicators (`= origin` / `local`) on tags in the branch panel.
- Out-of-sync highlights and commit count badges on the Pull and Push toolbar buttons, using shared core styles aligned with the VS Code extension.
- An experimental `experimental.newGraphVisual` setting with an initial modernized commit graph visual.

### Changed

- Pressing `Esc` closes the commit details / files panel rather than only clearing selection.
- Closing the files panel or switching commits automatically closes the open file diff.
- Refreshed the diff panel header and active mode button styling to match the rest of the app.
- Removed external repository sources (e.g. DevPanel) from the start screen and removed `out of date` badges from the repository switcher.

### Fixed

- Launching an external tool (such as VS Code) now settles the activity status spinner instead of leaving it stuck.

## [2.0.0] - 2026-12-11

### Added

- The Up and Down arrow keys step through the visible rows in the commit graph, including Uncommitted Changes.
- The Left and Right arrow keys step to a commit's first parent and to its child, preferring the checked-out branch and otherwise the earliest child.
- Hovering a commit's circle in the graph grows it smoothly and, after a short pause, shows a hint with the commit's title, author, short hash, and date, and what a click does.
- A root justfile gives grouped `just` recipes: `just install` builds and installs the app, `just run` builds and starts it, and `just verify` runs every check.

### Changed

- The submodule banner appears only for uninitialized or conflicted submodules, leaving submodules checked out at another commit to the repository dropdown badge.
- Clicking a parent commit in the Commit Details window selects that commit in the graph while keeping the window open on the parent's details.
- The files panel shows the same two cards for uncommitted changes and for a commit: a file card headed by its file count and line totals, with `+1 −1 M` rows, and a details card that starts with the author line. A switch in the file card's header shows the files as a tree or a flat list and is remembered, and the count badge takes the graph's first branch colour.
- The branch panel is made of the same cards: the filter field, then local branches, each remote, and tags, each in a card whose header no longer shows a count. Both side panels keep their buttons on a strip above the cards: add-remote on the left, close on the right.
- Folders, branch sections, and a commit's body fold with a short animation; menus, dialogs, and the commit window grow in from where they open; and the side panels slide in from their edge. All of it is skipped when the system asks for reduced motion.
- Narrow panels compact the commit details and commit composer headers without clipping or overlapping text, and disabled buttons inherit theme text contrast on dark backgrounds.

## [1.14.0] - 2026-12-10

### Added

- The bottom of the files panel shows the selection: one commit's author, date, hash, title, refs and Markdown-rendered body, with the body foldable; the commit form for uncommitted changes, with a title-length counter, a description preview, and Amend; how two selected commits relate; and a summary of more. See [commit details](docs/user-guide/commit-details.md).
- A details window opens in the middle of the app from the details area or by clicking a commit's circle in the graph.
- The commit form shows who the commit will be recorded as, and a window sets the author for this repository, for all repositories, or for the next commit only.

### Changed

- Double-clicking a commit or the uncommitted row opens the files panel on it instead of unfolding the row.

### Removed

- The details view that unfolded under a commit row, and with it the `autoCenterCommitDetailsView` setting.

## [1.13.0] - 2026-12-09

### Changed

- The repository dropdown lists only the opened folder's repositories, with submodules nested under their parent.
- The commit form has a title line and a description; Commit stays disabled until there is a title, and ticking Amend fills both from the last commit.
- The toolbar has separate Fetch and Pull buttons in place of the click-to-fetch, double-click-to-pull button, ordered Fetch, Pull, Push, Refresh.

### Fixed

- The commit filter shrinks as the toolbar narrows instead of sliding under its buttons; on a very narrow tab the repository selector shortens with an ellipsis and an empty filter folds away.
- Commits from the terminal or another tool no longer fail on index.lock while Commits refreshes: background Git calls take no optional locks.
- Right-clicking the HEAD row in the branch panel no longer offers to delete or merge the checked-out branch.

## [1.12.0] - 2026-11-01

### Added

- The branch Push to... dialog has a "Force push (--force-with-lease)" checkbox, which pushes rewritten history without overwriting remote commits you have not fetched.

## [1.11.0] - 2026-10-30

### Changed

- A file with an unresolved merge conflict is marked C (Conflicted) in the working-tree list instead of passing for a modified file.
- Commits uses bones with required startup extensions: when the commits component cannot load, startup stops with a dialog giving the reason instead of opening a blank window.
- Core settings are named `commits.<name>`, or `commits-vsc.<name>` for settings only VSCode Commits reads, instead of `an-dr-com-mit-s.<name>`; an existing `settings.json` is migrated when it is read.

### Removed

- The placeholder `hello` component no longer ships in releases or loads at startup.

## [1.10.0] - 2026-10-30

### Changed

- Commits uses bones 3.1.0 with its now opt-in WebAssembly extension host enabled; the extension ABI is unchanged, so the existing components load as before.
- Native build assembly, CI and release packaging use `cargo xtask`; npm frontend builds and the Windows installation helper remain available.

### Fixed

- Repeated source installations use Bones-compatible `version~instance` folders and leave previous build files intact.

## [1.9.2] - 2026-10-17

### Fixed

- Selecting an untracked file shows its whole contents as added lines instead of "This file has no contents to show".

## [1.9.1] - 2026-10-15

### Fixed

- Windows repository watching ignores Git metadata locks when the watched path and canonical metadata path differ in letter case, preventing unnecessary refreshes.
- Repository watching resolves junctions and Windows short paths before registering watches, so Git metadata locks are recognized and ignored through those paths too.

## [1.9.0] - 2026-10-14

### Added

- A second `commits` launch hands its arguments to the running window instead of opening another one, including launches received while a repository is still loading.
- `--show changes|conflicts|graph`, `--branch`, and `--commit` select a view, branch tip, or commit; a missing or out-of-range target shows a notice instead of an error.
- `--theme light|dark` and `--theme-file` style one session without changing saved settings.
- A repository health verdict beside the selector, such as Uncommitted, Behind, or Conflicts, which jumps to what needs attention when clicked. Its rules and conformance vectors are published for other tools.
- Repository lists supplied by other programs in `~/.commits/sources/`, shown as grouped selector sections with favourites first.
- ADR-013, which records these caller contracts as stable.

### Changed

- Commits now runs on the bones 2 kernel, which provides updates, desktop registration, single-instance handling, the development control channel, and folder watching.
- Command-line navigation searches at most 2,000 commits, the graph's own load limit, and its notice names that limit.
- Saving a light or dark preset in Settings replaces a palette supplied with `--theme-file`.

### Removed

- **Breaking:** `commits --rollback`. Use `commits --previous` to start the previous installed build.

### Fixed

- A launch with a path that cannot be opened no longer applies its navigation flags to the repository that is open.
- The in-progress operation banner shows correct staged, changed, untracked, and conflicted counts.
- Repository sources list a Windows folder once when its paths differ only in letter case.
- Opening the Open… menu refreshes repository sources.

## [1.8.1] - 2026-10-09

### Added

- Tagged releases publish a ZIP and manifest for each build type, and the app updates from the latest GitHub release for its own platform.

### Fixed

- The diff row highlight reaches the edge of a horizontally scrolled view.

## [1.8.0] - 2026-09-28

### Added

- Syntax highlighting in the full-diff panel.

## 1.7.0 - 2026-09-28

### Added

- The installed app registers with Windows and Linux desktops: folder actions, a Start Menu entry, and an application-list entry.

## 1.6.0 - 2026-09-09

### Added

- A ready or busy light beside the repository selector.
- Submodule status, remote management and push, and GitHub sign-in through the device flow.

## 1.5.1 - 2026-09-08

### Fixed

- A web view crash on Linux, a watcher deadlock, and hardened credential prompts.

## 1.5.0 - 2026-08-23

### Changed

- Clipboard, browser, file pickers, HTTPS fetch, self-update, and the wire codec come from bones instead of local copies.

## 1.4.0 - 2026-08-23

### Added

- A button bar for the side panels, each with its own toggle.

## 1.3.0 - 2026-08-21

### Added

- Open a repository or a diff in an external tool, such as VS Code.

## 1.2.0 - 2026-08-18

### Added

- Drag a branch or tag onto a commit in the graph.

## 1.1.0 - 2026-08-16

### Added

- The app replaces the launcher that started it with its own version.

### Fixed

- Windows ARM64 builds and the artifacts published for every Windows target.

## 1.0.1 - 2026-08-15

### Added

- Open a repository named on the command line, and every repository a folder holds.
- Watch the open repository and refresh when it changes outside the app.
- Create branches and tags, finish interrupted operations, and run commit actions natively.
- A tag list and foldable sections in the branch panel.
- Refs told apart by shape instead of by icon.

### Fixed

- Graph nodes drifting off their rows, dashed edges, missing tags, and a graph stuck loading.
- Every Git action reloading the graph from scratch, and switching branch losing the scroll position.
- Filtering the commit list hiding the graph.
- A partially staged file losing one of its two rows, and the changes panel listing paths instead of a tree.
- Settings failing to save while another process holds the file.

## [1.0.0] - 2026-08-08

### Added

- Settings apply live, in a redesigned dialog with sections and descriptions.
- A restructured File and About menu, the app icon in Windows executables, and a default and minimum window size.

## 0.3.1 - 2026-08-08

### Added

- A repository and submodule tree selector.

### Fixed

- Installs keep saves, extensions, and logs shared across version folders, and Install finds the launcher when run from a version folder.

## 0.3.0 - 2026-08-08

### Changed

- Installs keep each version in its own folder, and the launcher starts the newest, instead of copying over the previous build.

### Added

- A one-time confirmation after a successful update.

## 0.2.0 - 2026-08-07

### Added

- An About menu with version, Install, and Update; self-update with checksum-verified downloads; and an install script.
- Clone, open, and reveal the Commits repository from the File menu.
- Gravatar avatars for commit authors, and Tabler icons on the toolbar.

### Fixed

- The launcher's console window, and the web view's native context menu replacing the app's own.

## 0.1.0 - 2026-08-01

### Added

- The first standalone build: the shared repository graph and commit table in a bones window, native Git, file-backed settings and state, repository discovery, and credential prompts.

[Unreleased]: https://github.com/an-dr/commits/compare/v4.0.0...HEAD
[4.0.0]: https://github.com/an-dr/commits/compare/v3.1.0...v4.0.0
[3.1.0]: https://github.com/an-dr/commits/compare/v3.0.0...v3.1.0
[3.0.0]: https://github.com/an-dr/commits/compare/v2.6.0...v3.0.0
[2.6.0]: https://github.com/an-dr/commits/compare/v2.5.0...v2.6.0
[2.5.0]: https://github.com/an-dr/commits/compare/v2.4.0...v2.5.0
[2.4.0]: https://github.com/an-dr/commits/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/an-dr/commits/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/an-dr/commits/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/an-dr/commits/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/an-dr/commits/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/an-dr/commits/compare/v1.14.0...v2.0.0
[1.14.0]: https://github.com/an-dr/commits/compare/v1.13.0...v1.14.0
[1.13.0]: https://github.com/an-dr/commits/compare/v1.12.0...v1.13.0
[1.12.0]: https://github.com/an-dr/commits/compare/v1.11.0...v1.12.0
[1.11.0]: https://github.com/an-dr/commits/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/an-dr/commits/compare/v1.9.2...v1.10.0
[1.9.2]: https://github.com/an-dr/commits/compare/v1.9.1...v1.9.2
[1.9.1]: https://github.com/an-dr/commits/compare/v1.9.0...v1.9.1
[1.9.0]: https://github.com/an-dr/commits/compare/v1.8.1...v1.9.0
[1.8.1]: https://github.com/an-dr/commits/compare/v1.8.0...v1.8.1
[1.8.0]: https://github.com/an-dr/commits/compare/v1.0.0...v1.8.0
[1.0.0]: https://github.com/an-dr/commits/releases/tag/v1.0.0
