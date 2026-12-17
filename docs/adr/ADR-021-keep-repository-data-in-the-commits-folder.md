# ADR-021: Keep repository data in the .commits folder

Supersedes [ADR-018](ADR-018-reviews-are-snapshots-with-follow-ups.md) for the folder the reviews are in; the rest of it stands.

## Problem

Reviews are in `.tmp-code-review/`. The name says temporary, so people and cleanup scripts take it for something to delete, while it holds the only copy of the reviews. It does not say which application owns it, and it has no place for anything but reviews. AI agents are told the path by the skill that Commits installs, so it is a contract.

## Decision

- What Commits keeps in a repository is in `.commits/` at its root, each kind in a folder of its own: `reviews/` and `exports/`.
- `.commits/.gitignore` holds `*`, so nothing in the folder is committed.
- Commits moves the files of `.tmp-code-review/` the first time it reads or writes the reviews of a repository. It never overwrites a file in the new place; such a file stays in the old one.

## Rationale

- **The name says whose it is:** nobody deletes it as a leftover, and `~/.commits/` already holds the user's settings.
- **One ignored folder:** data that Commits adds later needs no new entry in the repository's root.
- **Moved once:** no code has to read two places.

## Rejected alternatives

- **Keep `.tmp-code-review/`:** no migration, but the misleading name becomes a contract with every agent that has the skill.
- **Keep reviews under `.git/`:** never committed and never mistaken for a leftover, but agents and people do not look there, and some tools refuse to write to it.
- **Read both folders:** an older Commits still sees its reviews, but two places can hold the same review with different comments.
