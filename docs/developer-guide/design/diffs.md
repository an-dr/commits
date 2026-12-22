# Diffs

What changed: the files of a commit, a comparison, the working tree, and the full diff of one file.

## Purpose

Answers `commitDetails`, `commitFileStats`, `commitComparison`, `workingTreeChanges`, and `fullDiffContent`, and shows the diff. What the user sees is described in [Commit details](../../user-guide/commit-details.md) and [Syntax highlighting](../../user-guide/syntax-highlighting.md).

## Behaviour

**Commit files.** The file list comes without line counts. The counts are a second message, because Git must read every file for them.

**Working tree.** A file with staged and unstaged changes has a row for each. A deleted file and an untracked one that Git recognises as the same file become one renamed row.

**Full diff.** The answer holds the diff as Git prints it, the old and new text of the file, and whether each side exists. The page needs both texts to show unchanged lines around the diff.

| Compared         | Old side                                          | New side         |
| ---------------- | ------------------------------------------------- | ---------------- |
| One commit       | Its first parent, or nothing for the first commit | The commit       |
| Two commits      | The first                                         | The second       |
| Staged changes   | The checked-out commit                            | The index        |
| Unstaged changes | The index                                         | The file on disk |

An untracked file has no diff in Git, so the host writes one in which every line is added.

**Highlighting** runs in the page with [highlight.js](https://highlightjs.org/) 11, bundled with only the listed grammars: all of them would make the page script about four times as large. It is synchronous. Shiki is more exact but loads a WebAssembly engine asynchronously, which does not fit a panel that draws on selection. The highlighter emits `hljs-*` classes, which the shared stylesheet maps to the `--syntax-*` colours of the [theme contract](../../../packages/core-ui-widgets/src/THEME.md); the desktop app sets them for each theme in `apps/commits/web/src/themes.ts`.

## Interfaces

| Part      | Code                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------ |
| Desktop   | `GitGraphBackend` in `apps/commits/host/src/backend/graph_backend.rs`, parsers in `git_parsers.rs`           |
| Extension | `packages/core-backend/src/queries`, parsers in `packages/core-backend/src/parsers`                          |
| Page      | `fullDiffPanel.ts`, `diffView.ts`, `wordDiff.ts`, and `syntaxHighlight.ts` in `packages/core-ui-widgets/src` |

## Failure cases

- **The commit cannot be read**: `commitDetails` is `null`, and the page shows an error dialog.
- **One side cannot be read**: it is reported as missing, and the rest is shown.

## Limits

Known defects are described in [Technical debt](../techdebt.md):

- The desktop app lists no files for a merge commit (BUG-011).
- The extension shows the output of the user's external diff tool when one is configured (BUG-012).
- The extension can show the diff of the wrong file when two are opened quickly (BUG-014).

By design:

- Unstaged renames are not looked for with more than 1,000 untracked files.
- The desktop app cannot compare the uncommitted row with a commit.
