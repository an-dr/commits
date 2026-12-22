# Graph page

How the page that shows the graph is put together, and where to change it.

## Purpose

Shows history, changes, and reviews, and sends what the user does to the host. It holds no Git logic. [Page messages](page-messages.md) covers the messages, [History](history.md) the data.

## Behaviour

**Start.** The product's own entry sets the global `viewState` and calls `setWebviewHost`, `setLocalizedStrings`, and then `startCommitsView`, which builds one `GitGraphView`. The view first draws the state saved from last time, then asks the host for fresh data.

**One refresh.**

1. `refresh` asks for the unfinished operation, the submodules, and the branches.
2. When the branches arrive, it asks for the commits.
3. When the commits arrive and differ from those shown, the table is rendered again as a whole, and then the graph. When they are the same, only the uncommitted row is updated.

The graph data, selection, open commit, and panel states are fields of `GitGraphView`. There is no other store and no framework: a part is redrawn by replacing its HTML.

**Drawing the graph.** `Graph` in `core-ui-widgets/src/graph.ts` works in two steps:

1. `loadCommits` turns each commit into a vertex, one per row, and links it to its loaded parents. It then takes the first vertex that still has a parent to connect, follows its first unconnected parent downwards, and reserves a lane in every row it passes. This repeats until no vertex is left. Each path followed is a branch with one colour, and a colour is used again below the row where its branch ended.
2. `render` draws the branches as SVG paths and the commits as circles, in `Vertex.draw`. A commit is filled with its branch's colour. The checked-out commit has the class `current` and is already hollow: an outline in the branch's colour, filled with the background colour by `webview-shell/assets/main.css`. The circle also opens the details window, so it must keep taking clicks. `Vertex.isMerge` counts only loaded parents, so it misses a merge whose second parent is not loaded.

The table and the graph are separate elements laid over each other. The row distance is measured from the drawn rows, not calculated, so circles stay on their rows at every density. When the lanes need more width than the graph may take, they move closer together, and what still does not fit fades out.

**Filter.** Filtering hides rows and builds the graph again from the visible commits. A line that skips hidden commits is dashed.

**Text.** Visible text comes from `l10n`, never from a literal in a widget. Its keys are declared in `core-protocol/src/l10nContract.ts` and its English text is in `webview-shell/src/l10n.ts`. The extension translates through VS Code; `npm run l10n:export` in `apps/vscode` updates its list of strings. The desktop app shows the English text.

## Interfaces

| To change                           | Start in                                                                              |
| ----------------------------------- | ------------------------------------------------------------------------------------- |
| What happens when an answer arrives | `core-ui-graph-view/src/main.ts`                                                      |
| Loading, selection, panels          | `core-ui-graph-view/src/graphView.ts`                                                 |
| Lines and circles                   | `core-ui-widgets/src/graph.ts`                                                        |
| A commit row                        | `core-ui-widgets/src/commitRows.ts`                                                   |
| Context menus                       | `commitMenu.ts` and `refMenus.ts` in `core-ui-graph-view/src`                         |
| Keys, and dragging branches or tags | `graphKeys.ts` and `refDragAndDrop.ts` in `core-ui-graph-view/src`                    |
| Main bar                            | `core-ui-graph-view/src/toolbar.ts`                                                   |
| Files, commit form, diff            | `filesPanel.ts`, `commitComposer.ts`, and `fullDiffPanel.ts` in `core-ui-widgets/src` |
| Page skeleton and styles            | `webview-shell`                                                                       |

All paths are below `packages/`.

To add an entry to a context menu:

1. Add it in `commitMenu.ts` or `refMenus.ts`, beside a similar one, with its text in `l10n`.
2. To copy text the page already has, send `copyToClipboard` with a `type` and the text. Both hosts answer it. A new `type` needs its name in `typeLabel` in `main.ts`, for the error message.
3. For anything the page does not have, add a [message](page-messages.md) first. The page does not know, for example, whether a tag is annotated: the hosts send only a tag's name and commit.

## Failure cases

- **The history cannot be read**: the page shows the error and a retry button.
- **The host never answers**: the page keeps waiting, and the spinner in the status pill stops after five minutes.

## Limits

- The table holds every loaded commit; rows out of sight are not left out. Load More Commits therefore makes each redraw slower.
- A refresh that arrives during a load can be lost (BUG-013 in [Technical debt](../techdebt.md)).
