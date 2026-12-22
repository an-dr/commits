# Reviews

Decided in [ADR-025](../architecture/adr/ADR-025-reviews-are-snapshots-with-follow-ups.md), [ADR-027](../architecture/adr/ADR-027-run-review-logic-in-the-page.md), and [ADR-021](../architecture/adr/ADR-021-keep-repository-data-in-the-commits-folder.md).

## Purpose

Lets a person comment on a change and come back to it. [The review use cases](../use-cases/reviews.md) say what users reach.

## Behaviour

- A review is a snapshot of the changes between two fixed commits. A follow-up review carries open comments to a moved branch.
- Reviews only read the repository. Each change is saved at once by replacing the review's file atomically.
- The Review view is shown in place of the graph, and Back returns to it: in the desktop app's one window, and in the extension's one Commits tab. The extension rebuilds that tab's page each time the tab is shown, except while a review or the progress view is open.
- The main window's file diff is the same diff as in reviews, without the review layer.

## Interfaces

All review behaviour runs in the page; the hosts only store files and read Git.

| Part                       | Responsibility                                                                                                                                                                  | Lives in                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Review model               | What a review is and its versioned file format                                                                                                                                  | `packages/core-protocol`                                  |
| Review logic               | Placing comments on lines, sorting comments for a follow-up, range membership, export; no I/O                                                                                   | `packages/core-review`                                    |
| Review view                | Review view, reviews in the status pill and their list, review dialogs                                                                                                          | `packages/core-ui-widgets`, `packages/core-ui-graph-view` |
| Graph marks                | Review chips and range highlight                                                                                                                                                | `packages/core-ui-graph-view`                             |
| File diff                  | One file's diff with expandable folds and the review's line picker and comment threads                                                                                          | `packages/core-ui-widgets` (`diffView.ts`)                |
| Review store and Git reads | Review files under `.commits/reviews/` ([ADR-021](../architecture/adr/ADR-021-keep-repository-data-in-the-commits-folder.md)); tree at a commit, commits in a range, merge base | `apps/commits/host` and `packages/core-backend`           |

## Failure cases

- **A review file with an unknown format version** is shown read-only.
