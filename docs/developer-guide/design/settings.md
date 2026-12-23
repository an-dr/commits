# Settings

How a setting gets from its store to the page, and how to add one. The file format and the options are in the [settings reference](../../user-guide/reference/settings.md); why there is one document is in [ADR-024](../architecture/adr/ADR-024-keep-one-settings-document-named-after-commits.md).

## Purpose

Lets both products read the same settings while each host keeps its own store.

## Behaviour

- **Desktop app**: the host reads `~/.commits/settings.json`, replaces invalid values with defaults, and sends the document to the page. The page builds `viewState` from it. A save goes to the host, which writes the file and sends the result back; the page then calls `applyLiveSettings`, so the open graph changes at once ([ADR-010](../architecture/adr/ADR-010-apply-settings-live-via-a-shared-core-update-hook.md)).
- **Extension**: `config.ts` reads VS Code's configuration, and `viewState` is written into the page when it is built. A value set only under a former name, with the prefix `commits.vsc.` or `commits-vsc.`, is still read.

The shared packages read `viewState` or the widget settings. They never know where a value is stored.

One file, `packages/core-protocol/src/settings.json`, lists every setting both products know, with its type, default, and options. A number with a `minimum` must be whole and at least that. The desktop host, the page, and the extension all read it. It also holds the defaults of the desktop app's own settings.

## Interfaces

To add a setting that both products read:

1. Add it to `core` in `settings.json`. That gives it a default, validation, and a control in the desktop settings editor.
2. Declare it in `apps/vscode/package.json`, named `commits.<name>`.
3. Add it to `GitGraphViewState` in `packages/core-protocol/src/types.ts`, and fill it in `createViewState` in `packages/core-protocol/src/settings.ts`, which builds the page's settings for both products.
4. Add it to the [settings reference](../../user-guide/reference/settings.md).
5. Run `npm run check:settings-compat`, which compares steps 1 and 2.

A setting only the extension reads has `"vscodeOnly": true` in the list and is named `commits.vsc.<name>`. It needs a reader in `apps/vscode/src/config.ts` instead of step 3. When the desktop app starts to use such a setting, remove `vscodeOnly` and rename it in the manifest: both products still read the value under the old name.

VS Code marks a wrong value but still returns it. `createViewState` and the core therefore use the default for one they cannot use.

A setting that changes what the core answers, such as the date type, goes to the core with each query: through `context` in `apps/commits/host/src/backend/queries.rs`, and through the query handlers in `apps/vscode/src/extension/messageHandler.ts`.

To add a setting only the desktop app reads, which belongs in `app`:

1. Add its default to `app` in `settings.json`, and its validation to `validate_app` in `apps/commits/host/src/backend/settings_doc.rs`.
2. Add it to `AppSettings` in `apps/commits/web/src/settings-schema.ts`, and its control to the settings editor in `apps/commits/web/src`.
3. Read it in the page. When the host needs it before the window opens, read the file at start, as `release_source` in `apps/commits/host/src/installation.rs` does; the window itself is described in `main.rs`. Such a setting applies after a restart.
4. Add it to the [settings reference](../../user-guide/reference/settings.md).

## Failure cases

- **The file is missing or malformed**: defaults are used, and the settings dialog shows a read error.
- **The file cannot be replaced**: the host tries five times, then reports the error; the old file stays.

## Limits

- An open graph in the extension shows a changed setting when it is next opened or shown again. The desktop app applies it at once.
