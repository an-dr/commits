# Settings reference

Every setting of both products, and the file the desktop app keeps them in. The extension's settings are in VS Code's own settings editor.

In the desktop app, the Settings button opens the application editor. It reads and atomically replaces one UTF-8 document at `~/.commits/settings.json` (`%USERPROFILE%` is the home directory on Windows). A missing or malformed file loads defaults; the app reports read and write failures in the dialog.

## Document format

The document separates portable extension settings from desktop appearance:

```json
{
  "version": 3,
  "core": {
    "commits.initialLoadCommits": 300,
    "commits.graphStyle": "rounded",
    "commits.vsc.showStatusBarItem": true
  },
  "app": {
    "mode": "system",
    "lightTheme": "paper",
    "darkTheme": "graphite",
    "timeFormat": "system",
    "updateManifestUrl": ""
  }
}
```

`core` contains the 43 settings that the VS Code extension in `apps/vscode` declares in its `contributes.configuration` manifest, with the same names, defaults, enums, arrays, and object values. A setting both apps read is named `commits.<name>`; one only the extension reads is named `commits.vsc.<name>` and is kept so the document stays complete. An entry copies between this file and VS Code's user `settings.json` unchanged. The extension's `commits.timeFormat` is the one exception: the app keeps its hour cycle in `app.timeFormat`. Known invalid values fall back to the default independently; they do not reset the rest of the document. Unknown keys in `core` and `app` survive an editor save so newer schema additions remain forward-compatible.

The desktop graph applies the shared webview settings: graph colours/style, the date shown, the uncommitted changes row, commit-loading counts, author visuals, density, columns, branch-panel layout, refresh shortcut, current-branch behavior, and dialog behavior. Settings for VS Code-only surfaces—SCM buttons, status bar, inline blame, tab icon, logging, and repository search—are stored compatibly but have no standalone surface yet.

## All settings

### Both products

In `core`, and in VS Code's settings.

| Setting                                             | Default                         | Values                                                                                  | What it does                                                                                                                                 |
| --------------------------------------------------- | ------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `commits.repository.commits.committedVisual`        | `"Avatar"`                      | `"Avatar"`, `"Initials"`                                                                | How each commit's author is shown in the Committed column: an avatar image or initials.                                                      |
| `commits.repository.commits.avatar.mode`            | `"Auto (Fetched then Pattern)"` | `"Auto (Fetched then Pattern)"`, `"Fetched Only"`, `"Procedural Pattern"`, `"Disabled"` | Where avatar images come from: fetched online, generated locally, or disabled.                                                               |
| `commits.repository.commits.avatar.size`            | `"Normal"`                      | `"Normal"`, `"Small"`                                                                   | Size of author avatars in the commits table.                                                                                                 |
| `commits.repository.commits.avatar.shape`           | `"Circle"`                      | `"Circle"`, `"Square"`                                                                  | Shape of author avatars in the commits table.                                                                                                |
| `commits.fetchAvatars`                              | `true`                          | `true`, `false`                                                                         | Allows fetching author pictures over the network; see [Network and privacy](../network.md).                                                  |
| `commits.graphColours`                              | five colours                    | Any number of colours                                                                   | Colour palette cycled across the commit graph's branch lines.                                                                                |
| `commits.graphStyle`                                | `"rounded"`                     | `"rounded"`, `"angular"`                                                                | Corner style of the commit graph's branch lines: rounded or angular.                                                                         |
| `commits.initialLoadCommits`                        | `300`                           | A whole number, from 1                                                                  | How many commits to load when a repository is first opened.                                                                                  |
| `commits.loadMoreCommits`                           | `100`                           | A whole number, from 1                                                                  | How many additional commits to load each time more are requested.                                                                            |
| `commits.showCurrentBranchByDefault`                | `false`                         | `true`, `false`                                                                         | Filters the graph to the current branch by default when a repository opens.                                                                  |
| `commits.showUncommittedChanges`                    | `true`                          | `true`, `false`                                                                         | Shows an entry for uncommitted changes at the top of the commit graph.                                                                       |
| `commits.dateType`                                  | `"Author Date"`                 | `"Author Date"`, `"Commit Date"`                                                        | Which Git date is shown: the author date or the commit date.                                                                                 |
| `commits.branchPanel.groupsFirst`                   | `true`                          | `true`, `false`                                                                         | Lists branch groups before individual branches in the branches panel.                                                                        |
| `commits.commitPanel.autoTabHeight`                 | `480`                           | A number                                                                                | Panel height in pixels below which the Commit Panel automatically switches to tabbed cards.                                                  |
| `commits.experimental.newGraphVisual`               | `false`                         | `true`, `false`                                                                         | Enables experimental compact pill-shaped branch and tag badges in the commit graph.                                                          |
| `commits.branchPanel.flattenSingleChildGroups`      | `true`                          | `true`, `false`                                                                         | Collapses a branch group that contains only one branch into that branch.                                                                     |
| `commits.dialog.repoInProgress.confirmAbort`        | `true`                          | `true`, `false`                                                                         | Asks for confirmation before aborting an in-progress Git operation (merge, rebase, etc.).                                                    |
| `commits.uiDensity`                                 | `"Normal"`                      | `"Big"`, `"Normal"`, `"Compact"`                                                        | Overall spacing and sizing of the interface.                                                                                                 |
| `commits.repository.commits.columnVisibility`       | all `true`                      | An object with `Diff`, `Committed`, `ID`                                                | Which optional columns (Diff, Committed, ID) are shown in the commits table.                                                                 |
| `commits.repository.commits.diffDisplay`            | `"Size"`                        | `"Size"`, `"Numbers"`                                                                   | How per-commit diff size is shown in the commits table: compact T-shirt size badges (S, M, L, XL) or exact +N -M line counts.                |
| `commits.repository.commits.diffSize.smallToMedium` | `100`                           | A number                                                                                | Changed lines above which a commit shows as M instead of S in the Diff column. 100: Google's "usually a reasonable size" for a change.       |
| `commits.repository.commits.diffSize.mediumToLarge` | `400`                           | A number                                                                                | Changed lines above which a commit shows as L instead of M in the Diff column. 400: past it, reviewers find fewer defects (SmartBear study). |
| `commits.repository.commits.diffSize.largeToXl`     | `1000`                          | A number                                                                                | Changed lines above which a commit shows as XL instead of L in the Diff column. 1000: Google's "usually too large" for a change.             |
| `commits.keyboardShortcut.refresh`                  | `"CTRL/CMD + R"`                | `"UNASSIGNED"`, or `"CTRL/CMD + "` and a letter                                         | Keyboard shortcut that refreshes the commit graph.                                                                                           |

### VS Code extension only

The desktop app keeps these in `core` and does not use them.

| Setting                                            | Default                                | Values                                             | What it does                                                                                                                   |
| -------------------------------------------------- | -------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `commits.vsc.scmButtons.fetch`                     | `true`                                 | `true`, `false`                                    | Shows the Fetch button in the source control toolbar.                                                                          |
| `commits.vsc.scmButtons.pull`                      | `true`                                 | `true`, `false`                                    | Shows the Pull button in the source control toolbar.                                                                           |
| `commits.vsc.scmButtons.push`                      | `true`                                 | `true`, `false`                                    | Shows the Push button in the source control toolbar.                                                                           |
| `commits.vsc.maxDepthOfRepoSearch`                 | `0`                                    | A number                                           | How many folder levels below each workspace folder are searched for repositories. 0 looks at the workspace folder itself only. |
| `commits.vsc.showStatusBarItem`                    | `true`                                 | `true`, `false`                                    | Shows a Commits item in the status bar.                                                                                        |
| `commits.vsc.statusBarIconOnly`                    | `true`                                 | `true`, `false`                                    | Shows only an icon in the status bar item, without a text label.                                                               |
| `commits.vsc.blame.inlineMessageEnabled`           | `false`                                | `true`, `false`                                    | Shows an inline blame message at the cursor in the editor.                                                                     |
| `commits.vsc.inlineBlame.enabled`                  | `false`                                | `true`, `false`                                    | Enables the inline blame feature.                                                                                              |
| `commits.vsc.blame.inlineMessageFormat`            | `"Blame ${author.name} (${time.ago})"` | Text                                               | Template for the inline blame message text.                                                                                    |
| `commits.vsc.blame.inlineMessageNoCommit`          | `"Not Committed Yet"`                  | Text                                               | Inline blame text shown for lines that have not been committed yet.                                                            |
| `commits.vsc.blame.inlineMessageMargin`            | `2`                                    | A number                                           | Left margin, in characters, before the inline blame message.                                                                   |
| `commits.vsc.blame.currentUserAlias`               | `""`                                   | Text                                               | Name shown for your own commits in blame, in place of your Git author name.                                                    |
| `commits.vsc.blame.ignoreWhitespace`               | `false`                                | `true`, `false`                                    | Ignores whitespace-only changes when attributing blame.                                                                        |
| `commits.vsc.blame.delayBlame`                     | `0`                                    | A number                                           | Milliseconds to wait after the cursor stops moving before showing inline blame.                                                |
| `commits.vsc.blame.maxLineCount`                   | `16384`                                | A number                                           | Skips inline blame for files with more than this many lines.                                                                   |
| `commits.vsc.blame.extendedHoverInformation`       | `"off"`                                | `"off"`, `"inline-status"`, `"inline"`, `"status"` | What extra detail the blame hover shows: status, commit message, both, or neither.                                             |
| `commits.vsc.blame.detectMoveOrCopyFromOtherFiles` | `0`                                    | `0`, `1`, `2`, `3`                                 | How hard to look for a line's origin in other files when it was moved or copied.                                               |
| `commits.vsc.logLevel`                             | `"Info"`                               | `"Debug"`, `"Info"`, `"Warning"`, `"Error"`        | Minimum severity of log messages written to the output channel.                                                                |
| `commits.vsc.statusBarItem.dirtyIndicator`         | `"+N -M"`                              | `"+N -M"`, `"*"`, `"none"`                         | How uncommitted changes are indicated on the status bar item.                                                                  |

The extension also has `commits.timeFormat`, with the values of `app.timeFormat`.

### Desktop app only

In `app`.

| Setting                       | Default      | Values                          | What it does                                                       |
| ----------------------------- | ------------ | ------------------------------- | ------------------------------------------------------------------ |
| `app.mode`                    | `"system"`   | `"system"`, `"light"`, `"dark"` | [Appearance](#appearance)                                          |
| `app.lightTheme`              | `"paper"`    | [Light presets](#appearance)    | The theme in light mode                                            |
| `app.darkTheme`               | `"graphite"` | [Dark presets](#appearance)     | The theme in dark mode                                             |
| `app.timeFormat`              | `"system"`   | `"system"`, `"12h"`, `"24h"`    | The hour cycle in the date column                                  |
| `app.updateManifestUrl`       | `""`         | An HTTPS address                | Where the app looks for updates; empty means GitHub. Read at start |
| `app.navigationMaxCommits`    | `2000`       | From 1                          | [Command-line history search](#command-line-history-search)        |
| `app["external-tools.tools"]` | VS Code      | Up to five tools                | [External tools](#external-tools)                                  |

## Appearance

`app.mode` is `system`, `light`, or `dark`. System mode follows operating-system changes live. `lightTheme` and `darkTheme` are always stored separately, so switching modes never discards either choice.

`app.timeFormat` is `system`, `12h`, or `24h`, and controls the hour cycle used by the compact commit-date column: `system` resolves the 12/24-hour convention from the display locale (`Intl.DateTimeFormat`'s default), while `12h`/`24h` force one regardless of locale. This is a desktop-only display preference with no equivalent in VSCode Commits' settings, which is why it lives in `app` rather than `core`.

| Light presets                               | Dark presets                              |
| ------------------------------------------- | ----------------------------------------- |
| Paper (`paper`)                             | Graphite (`graphite`)                     |
| Solarized Light (`solarized-light`)         | Midnight (`midnight`)                     |
| High Contrast Light (`high-contrast-light`) | High Contrast Dark (`high-contrast-dark`) |

Appearance changes apply and save automatically as you edit them, without a Save button. Shared graph settings apply to the open graph as soon as they are saved.

`app.updateManifestUrl` is empty by default, which checks the latest GitHub release for this build's platform. Setting it points the check at another manifest instead. See [`updating.md`](../updating.md) for the manifest format and the release channel.

## External tools

`app["external-tools.tools"]` lists the programs the app can hand a repository or a file to, and everything this feature owns lives under that `external-tools.` division. A fresh install ships with VS Code configured, so the Open in button is there to be found; emptying the list removes the button and returns the file tree's double click to the built-in diff panel. A settings document written before tools existed says nothing about them and takes the default, rather than losing the feature without a word.

```json
"external-tools.tools": [
  {
    "name": "VS Code",
    "command": "code",
    "openArgs": ["{repo}"],
    "diffArgs": ["--diff", "{left}", "{right}"]
  }
]
```

`command` is the program, looked up on `PATH` or given as a full path. `openArgs` and `diffArgs` are argument vectors rather than command lines: each entry is passed to the program as one argument, so a path containing a space needs no quoting and a file name containing a shell metacharacter cannot start a second command. A tool with an empty `openArgs` is not offered by the Open in button, and one with an empty `diffArgs` is never used for a diff.

Three placeholders are substituted:

| Placeholder | Becomes                        | Substituted by                       |
| ----------- | ------------------------------ | ------------------------------------ |
| `{repo}`    | the open repository's path     | the page, which knows the repository |
| `{left}`    | the older revision of the file | the host, which writes the file      |
| `{right}`   | the newer revision of the file | the host, which writes the file      |

The diff placeholders are files the host writes into a temporary directory, one per side, because the revisions being compared exist as objects in the repository rather than as files on disk. They keep the file's own name, so the tool's title bar reads as the user expects, and they are left behind for the tool to read for as long as it needs them.

The first tool in the list is the one the Open in button runs when clicked; the rest are offered under its chevron, which also carries "Configure tools" — so the list is reachable even when only one tool is set up. The first tool with a non-empty `diffArgs` is the one a double-clicked file opens in. At most five tools are kept, whatever the file lists.

A document written before the key was namespaced is still read: a bare `tools` key is used when `external-tools.tools` is absent, and the namespaced key is what gets written back.

A tool without a `command` is dropped when the file is read, and its neighbours are kept, the same way an invalid `core` value falls back on its own.

The settings editor gives external tools their own section: one card per tool, each with a `VS Code` or `Custom` selector, a name, a command, and the two argument fields, an argument to a line. Cards can be added up to the limit and removed individually; removing the last one leaves no button, which is a legitimate choice. Choosing `VS Code` fills the fields and locks them rather than hiding them, so the preset is not a black box; a tool whose command matches the preset but whose arguments do not reads as `Custom`, so re-selecting the preset cannot quietly overwrite an edit.

## Migration and safety

A version 2 document is read as version 3 by renaming its `an-dr-com-mit-s.` keys: VS Code-only settings to `commits.vsc.`, every other key, unknown ones included, to `commits.`. Existing version 3 keys under the former `commits-vsc.` prefix are also migrated to `commits.vsc.` on read, and `commits.vsc.dateType` and `commits.vsc.showUncommittedChanges`, once read by the extension alone, become `commits.dateType` and `commits.showUncommittedChanges`. The next save writes version 3. The old version 1 `commitLimit` becomes `commits.initialLoadCommits`, and its `theme` becomes `app.mode`. `includeRemotes` has no equivalent in VSCode Commits' manifest and is not copied into `core`. Recent repositories are kept in the app's `state` folder rather than in this file.

The app writes a temporary file in the same folder, flushes it, and replaces `settings.json` in one step, so an interrupted save leaves the previous settings intact.

Both apps take the names, defaults, and options from one list, `packages/core-protocol/src/settings.json`. The checker compares it with the extension's manifest in `apps/vscode`, key by key:

```sh
npm run check:settings-compat
```

## Command-line history search

`app.navigationMaxCommits` limits the history loaded to select a command-line commit or branch tip. It defaults to 2,000 and accepts positive integers in `settings.json`; a larger one finds older commits but takes longer. Session theme overrides never write this file. `app.updateManifestUrl` is read by the native host at startup; restart after changing it.
