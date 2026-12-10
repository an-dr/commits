# Commit details

The bottom of the files panel is a details area that follows the selection in the graph. Every state puts the same things in the same places: who and which on the first row, the title under it, the body or a summary next, and the actions last.

- **One commit** shows its author and relative date, short hash, title, refs in the graph's shapes, body, and change counts. The chevron next to the title folds the body away, and the choice is remembered. The ⤢ button opens a window with every detail, centred over the whole app.
- **Uncommitted changes** show the commit form in the same places. The first row is who the commit will be recorded as, with the config level it comes from. The title, with a length counter (amber past 50 characters, red past 72), and the description share one card, with Write and Preview tabs for the description. Amend and the Commit button come last; Ctrl+Enter commits.
- **Two commits** show the older and the newer side by side, whether one descends from the other in the loaded history, and the counts of the diff between them. ⇄ swaps the direction of the diff.
- **Three or more commits** show the count, the date span, commits per author, and their titles. Clicking a title selects that commit.

## Opening a commit

A single click selects a commit or the uncommitted row. A double click selects it and opens the files panel when it is hidden. Clicking a commit's circle in the graph selects it and opens its details window.

## Commit messages

Commit messages in the area and the window are rendered as Markdown: paragraphs, headings, lists, quotes, code, emphasis, and http(s) links. Any HTML in a message is shown as text, and a link with any other scheme stays text.

## Commit author

✎ on the commit form opens the author window. It shows the name and email the next commit will be recorded as and saves them to one of three places:

| Choice           | What it does                                                        |
| ---------------- | ------------------------------------------------------------------- |
| This commit only | Passes `--author` on the next commit, then forgets it                |
| This repository  | Runs `git config --local user.name` and `user.email`                 |
| All repositories | Runs `git config --global user.name` and `user.email`                |

**Use configured** drops a one-commit author and returns to the configured identity.
