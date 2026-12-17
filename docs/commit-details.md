# Commit details

The files panel is two cards that follow the selection in the graph: a file card on top and a details card under it. The file card is the same in every state: a header with the list's name, its file count, and its line totals, then one row per file with its counts and status letter. Uncommitted changes call it Changes, mark each row staged or not, and offer a Clean Working Tree action in the header (to stash with an optional message, revert tracked files, clean untracked files, or reset submodules, remembering the last selection); a commit or a comparison calls it Files. The switch at the right end of the header shows the files nested in their folders or as one flat list, each row followed by its folder; the choice applies to every file card and is remembered. The panel's close button sits on the strip above the cards.

The details card puts the same things in the same places in every state: who and which on the first row, the title under it, the body or a summary next, and the actions last. In stacked mode, the details card is capped at half the panel height and scrolls internally so long commit messages never push the file list off-screen.

- **One commit** shows its author and relative date, short hash, title, refs in the graph's shapes, body, and a bar with its parents. On a narrow panel the author text folds away so the avatar represents the author, and the relative date stacks under the short hash. The chevron next to the title folds the body away, and the choice is remembered. The ⤢ button opens a window with every detail, centred over the whole app; clicking a parent hash inside that window selects the parent in the graph and updates the window in place.
- **Uncommitted changes** show the commit form in the details card. Its first row is who the commit will be recorded as, with the config level it comes from. The title, with a length counter (amber past 50 characters, red past 72), and the description follow in the same card, with Write and Preview tabs for the description. Amend and the Commit button come last; Ctrl+Enter commits.
- **Two commits** show the older and the newer side by side, whether one descends from the other in the loaded history, and the counts of the diff between them. ⇄ swaps the direction of the diff.
- **Three or more commits** show the count, the date span, commits per author, and their titles. Clicking a title selects that commit.

## Opening a commit

A single click selects a commit or the uncommitted row, and the Up and Down arrow keys step through the visible rows in the graph. The Left and Right arrow keys follow history instead: Left moves to the first parent, and Right moves to a child, preferring the checked-out branch and otherwise the earliest child; from the checked-out commit, Right reaches the uncommitted row. A double click selects a row and opens the files panel when it is hidden. Clicking a commit's circle in the graph selects it and opens its details window.

## Changed words

In the unified and side-by-side diff, a changed line keeps its line colour, and the words that differ from the line it replaced are marked in a stronger shade, so a one-character change stands out in a long line. A removed line is compared with the added line at the same place in the block that replaces it. Lines that share less than a third of their text, or have more than 400 words, are not marked: their line colour already says that they differ. The review view shows the same marks.

## Commit messages

Commit messages in the area and the window are rendered as Markdown: paragraphs, headings, lists, quotes, code, emphasis, and http(s) links. Any HTML in a message is shown as text, and a link with any other scheme stays text.

## Commit author

✎ on the commit form opens the author window. It shows the name and email the next commit will be recorded as and saves them to one of three places:

| Choice           | What it does                                          |
| ---------------- | ----------------------------------------------------- |
| This commit only | Passes `--author` on the next commit, then forgets it |
| This repository  | Runs `git config --local user.name` and `user.email`  |
| All repositories | Runs `git config --global user.name` and `user.email` |

**Use configured** drops a one-commit author and returns to the configured identity.
