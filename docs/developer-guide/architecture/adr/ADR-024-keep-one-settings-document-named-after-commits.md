# ADR-024: Keep one settings document, with keys named after Commits

Supersedes [ADR-009](archived/ADR-009-separate-extension-compatible-and-desktop-settings.md) and [ADR-014](archived/ADR-014-name-core-settings-after-commits.md).

## Problem

The desktop app reads the same settings as the VS Code extension and adds its own, such as the theme. Mixed together, the two sets drift and their owner is unclear; in separate files, one edit is no longer saved in one step. A user who reads or copies an entry also needs to see which product it belongs to.

## Decision

- The desktop app keeps one versioned document, `~/.commits/settings.json`, with two objects: `core` for the extension's settings and `app` for the desktop app's own.
- `core` holds every setting the extension declares, with the same names and value shapes, so an entry copies between the two products unchanged. The hour cycle, which the desktop app keeps in `app`, is the one exception.
- A setting both products read is named `commits.<name>`; one that only the extension reads is named `commits.vsc.<name>`.
- Unknown keys survive a save. A document of an older version, or with older key names, is migrated when it is read.
- The native host owns the file: it validates the document and replaces it in one step. A check compares the names with the extension's manifest.

## Rationale

One document is easy to inspect and back up, and an interrupted save leaves it whole. Names after the product say what a key belongs to, and the `vsc` division marks what the desktop app stores without using. Keeping unknown keys lets an older app open a newer document without losing values.

## Rejected alternatives

- **One flat object:** can be pasted directly, but the app's keys can collide with future ones of the extension.
- **Separate files for `core` and `app`:** clear owners, but a save is no longer one step and users have two files to manage.
- **The extension's repository name as the prefix:** a name no user recognizes.
- **Leaving extension-only settings out:** a smaller file, but a save would delete values copied from VS Code.
