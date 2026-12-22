# ADR-025: Reviews are snapshots with follow-ups

Supersedes [ADR-018](archived/ADR-018-reviews-are-snapshots-with-follow-ups.md).

## Problem

A reviewer comments on a branch, and the author then pushes fixes, rebases, or force-pushes. A review that follows the branch has to decide after every change which comments still point at the right lines, and once a rebase removes the commits it was made on, it has nothing to compare against. Reviewers also keep several reviews and return to them.

## Decision

A review is a snapshot: it covers the changes between two fixed commits, its base and its head, and they never change after it is created. A branch review records the branch name only as a label.

- When the reviewed branch moves on, the review is marked outdated and otherwise left as it was.
- A follow-up review is a new review at the branch's new head, linked to the previous one. Creating it sorts each open comment once: still applies, code changed, or file gone. A comment stores the text of the lines it was written on, so sorting compares text and works when the old commits no longer exist.
- Each review is one versioned file in the repository's Commits folder, whose place is decided in [ADR-021](ADR-021-keep-repository-data-in-the-commits-folder.md).
- A review whose branch was merged or deleted is closed automatically; closed reviews are kept until deleted.

## Rationale

- **Rebases and force-pushes are ordinary:** a snapshot never depends on commits staying reachable.
- **One moment of re-evaluation:** the reviewer decides about old comments when they choose to look again, instead of the app moving them silently on every push.
- **A readable history:** a chain of reviews shows what was looked at, what was said, and the verdict at each step.
- **One file per review:** reviews are listed, opened, and deleted independently, and a damaged file affects one review.

## Rejected alternatives

- **Reviews that follow the branch:** each push re-anchors every comment; after a rebase the old lines cannot be found, and the reviewer cannot tell what changed since they looked.
- **One review per repository:** one file to share with other tools, but it rules out keeping several reviews.
