# Settings

How a setting gets from its store to the page, and how to add one. The file format and the options are in the [settings reference](../../user-guide/reference/settings.md); why there is one document is in [ADR-024](../architecture/adr/ADR-024-keep-one-settings-document-named-after-commits.md).

## Purpose

Lets both products read the same settings while each host keeps its own store.

## Behaviour

- **Desktop app**: the host reads `~/.commits/settings.json`, replaces invalid values with defaults, and sends the document to the page. The page builds `viewState` from it. A save goes to the host, which writes the file and sends the result back; the page then calls `applyLiveSettings`, so the open graph changes at once ([ADR-010](../architecture/adr/ADR-010-apply-settings-live-via-a-shared-core-update-hook.md)).
- **Extension**: `config.ts` reads VS Code's configuration, and `viewState` is written into the page when it is built. A value set only under the former `commits-vsc.` prefix is still read.

The shared packages read `viewState` or the widget settings. They never know where a value is stored.

## Interfaces

To add a setting that both products read:

1. Declare it in `apps/vscode/package.json`, named `commits.<name>`.
2. Read it in `apps/vscode/src/config.ts`.
3. Add it to the desktop catalog in `apps/commits/web/src/settings-schema.ts`, which also builds the settings editor.
4. Add its default to `apps/commits/host/src/backend/settings_doc.rs`.
5. Add it to `GitGraphViewState` in `packages/core-protocol/src/types.ts`, and fill it in both hosts: `apps/commits/web/src/settings.ts`, and `apps/vscode/src/extension/webviewHtml.ts`.
6. Run `npm run check:settings-compat`, which compares steps 1 and 3.

A setting only the extension reads is named `commits.vsc.<name>` and needs steps 1 to 4 and 6.

To add a setting only the desktop app reads, which belongs in `app`:

1. Add its default to `default_app_settings` in `settings_doc.rs`, and its validation beside the others there.
2. Add it to `AppSettings` in `settings-schema.ts`, and its control to the settings editor in `apps/commits/web/src`.
3. Read it in the page. When the host needs it before the window opens, read the file at start, as `release_source` in `apps/commits/host/src/installation.rs` does; the window itself is described in `main.rs`. Such a setting applies after a restart.
4. Add it to the [settings reference](../../user-guide/reference/settings.md).

## Failure cases

- **The file is missing or malformed**: defaults are used, and the settings dialog shows a read error.
- **The file cannot be replaced**: the host tries five times, then reports the error; the old file stays.

## Limits

- Nothing checks that the defaults in step 4 match those in steps 1 and 3.
- `commitPanel.autoTabHeight` and `experimental.newGraphVisual` have no effect in the extension.
