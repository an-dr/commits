# ADR-020: Keep the title bar for what only the desktop app has

## Problem

The desktop app draws its own title bar above the page it shares with the VS Code extension, and the extension has no such bar. A feature both products have, such as the status of an AI agent, then needs a second place and a second implementation in the extension, and users of one product do not find it where the other has it.

## Decision

- The title bar holds only what the extension does not have: the window buttons, the application menu, the desktop app's own settings and updates, and tools that only the desktop app runs.
- Anything both products have is part of the shared page: its state is in the main bar, and its details open over the graph, as reviews do ([ADR-019](archived/ADR-019-run-review-logic-in-the-page.md)).
- The extension may also show the same state in VS Code's own places, such as the status bar and its sidebar; a click there opens the shared page.

## Rationale

- **One implementation:** a feature in the shared page is written, tested, and translated once.
- **One place to look:** a user who knows one product finds the feature in the other.
- **A simple test for new controls:** whether the extension has the feature decides where it goes.

## Rejected alternatives

- **Use the title bar for whatever needs attention:** it is always visible, but the extension needs a copy elsewhere, and the bar fills up with unrelated controls.
- **Leave the title bar to the operating system:** the application menu then needs a row of its own above the main bar.
