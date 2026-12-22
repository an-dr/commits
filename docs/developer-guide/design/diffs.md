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

An untracked file has no diff in Git, so the core writes one in which every line is added, without the carriage returns of Windows line endings.

A binary file is named as binary, and its contents are never sent. Text that is not UTF-8 is shown with replacement characters.

**Highlighting** runs in the page with [highlight.js](https://highlightjs.org/) 11, bundled with only the listed grammars: all of them would make the page script about four times as large. It is synchronous. Shiki is more exact but loads a WebAssembly engine asynchronously, which does not fit a panel that draws on selection. The highlighter emits `hljs-*` classes, which the shared stylesheet maps to the `--syntax-*` colours of the [theme contract](../../../packages/core-ui-widgets/src/THEME.md); the desktop app sets them for each theme in `apps/commits/web/src/themes.ts`.

## Interfaces

| Part      | Code                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------ |
| Logic     | `commit.rs`, `diff.rs`, and `working_tree.rs` in `crates/core/src/query`                                                 |
| Desktop   | `GitQueries` in `apps/commits/host/src/backend/queries.rs`                                                               |
| Extension | `QUERIES` in `apps/vscode/src/extension/messageHandler.ts`, and `answerQuery` in `packages/core-backend/src/coreHost.ts` |
| Page      | `fullDiffPanel.ts`, `diffView.ts`, `wordDiff.ts`, and `syntaxHighlight.ts` in `packages/core-ui-widgets/src`             |

## Failure cases

- **The commit cannot be read**: `commitDetails` is `null`, and the page shows an error dialog.
- **One side cannot be read**: it is reported as missing, and the rest is shown. That includes a file on disk over 4 MB, and one that a link leads to outside the repository.

## Limits

- Unstaged renames are not looked for with more than 1,000 untracked files.
- The desktop app cannot compare the uncommitted row with a commit.
