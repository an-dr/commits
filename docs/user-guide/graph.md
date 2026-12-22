# The graph

Finding your way in the history, with the mouse and the keyboard. What the panels show for a selected commit is in [Commit details](commit-details.md).

## Selecting

| Action                      | Result                                                    |
| --------------------------- | --------------------------------------------------------- |
| Click a commit              | Selects it and shows its files                            |
| Ctrl+click (Cmd on macOS)   | Adds a commit to the selection, or removes it             |
| Shift+click                 | Selects every commit from the last one clicked            |
| Double-click a commit       | Also opens the files panel                                |
| Click a commit's circle     | Opens a window with every detail                          |
| Click a branch in the panel | Shows only that branch; with Ctrl, adds it to those shown |

Two selected commits are compared with each other.

## Keyboard

| Key         | Result                                                                                                 |
| ----------- | ------------------------------------------------------------------------------------------------------ |
| Up, Down    | Previous or next row                                                                                   |
| Left, Right | Parent or child commit                                                                                 |
| Ctrl+F      | Find in the graph; Enter and Shift+Enter go to the next and previous match                             |
| Ctrl+R      | Refresh; the setting `commits.keyboardShortcut.refresh` changes the key                                |
| Ctrl+Enter  | Commit, in the commit form                                                                             |
| Escape      | Closes one thing at a time: a dialog or menu, the diff, the files panel, and then clears the selection |

## Finding and filtering

**Find** marks matching commits and leaves the graph as it is. **Filter commits…** in the main bar hides every commit whose message, author, email, or hash does not match; a dashed line shows where commits between two rows are hidden. Both search only the loaded commits.

## Dragging branches and tags

Drag a label onto another commit. A menu asks what to do, and each choice is confirmed before Git runs:

| Dragged                | Choices                                              |
| ---------------------- | ---------------------------------------------------- |
| The checked-out branch | Reset it to the commit, or rebase it onto the commit |
| Another branch         | Move it to the commit                                |
| A tag                  | Move it to the commit                                |

Moving a branch or resetting it can leave commits that no branch reaches any more.
