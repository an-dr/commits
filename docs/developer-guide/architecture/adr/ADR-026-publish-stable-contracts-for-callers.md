# ADR-026: Publish stable contracts for callers

Supersedes [ADR-013](archived/ADR-013-publish-stable-contracts-for-callers.md), which also kept a page server that the desktop app no longer has.

## Problem

Other programs drive the desktop app: a launcher or editor opens a repository at a branch or commit, hands a second launch to the running window, styles a session, offers its own repository lists, and shows the same health verdict beside its own interface. Without a recorded rule, a change to a flag, a file field, or a verdict looks like an internal refactoring and breaks those callers silently.

## Decision

Commits owns four caller contracts. Each is documented in the [user guide's reference](../../../user-guide/index.md#reference), kept stable, and held by tests:

- the command line and the handoff to a running window;
- repository health facts, rules, and verdicts, with test vectors other tools can run;
- repository source files;
- session theme files.

Files carry an integer `version`. Commits reads version 1, ignores unknown fields, and skips a file whose version is higher than it understands. Unknown flags and invalid values are ignored rather than refused. A change that would break an existing caller needs a new version or a new flag, not an edit of the old meaning.

## Rationale

A caller can rely only on what is written down and tested. Ignoring unknown fields and flags lets either side be older than the other, and skipping higher versions avoids misreading a format whose meaning changed.

## Rejected alternatives

- **Undocumented, internal interfaces:** the first rename breaks callers without warning.
- **Refusing unknown flags and fields:** stricter, but every addition then breaks whichever side is older.
