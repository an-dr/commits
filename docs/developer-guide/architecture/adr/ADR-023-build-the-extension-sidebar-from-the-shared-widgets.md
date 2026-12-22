# ADR-023: Build the extension's sidebar from the shared widgets

Supersedes [ADR-VSC-005](archived/ADR-VSC-005-build-the-sidebar-from-the-shared-widgets.md).

## Problem

VS Code users stage and commit from a sidebar while they edit. The graph page is too wide for one, and a sidebar with its own widgets and Git code looks and behaves differently from the tab. ADR-VSC-005 answered this while the extension lived in another repository: it named a submodule as the source of the widgets and put the branch panel and the graph into the sidebar. Neither is true any more.

## Decision

- The sidebar is a separate page of the extension, in `apps/vscode/src/sidebar` and `apps/vscode/src/webview/sidebar`. The desktop app has none.
- The page is composed of widgets from `core-ui-widgets`. It does not use `core-ui-graph-view`.
- It shows what a commit needs: the repository and its status, the checked-out branch, the current commit, the changes, and the commit form. Branches, history, reviews, and agent progress open in the graph tab.
- It runs on the same graph surface and message handlers as the tab, so a Git action has one implementation in the extension.
- A widget the sidebar needs and only the graph view has moves to `core-ui-widgets`. The sidebar's layout stays in its own `sidebar.css`.

## Rationale

A sidebar is specific to VS Code, so its page belongs to the extension. The widgets are not, and sharing them keeps the sidebar and the tab alike without extra work. Leaving history to the tab keeps the sidebar usable at its narrow width.

## Rejected alternatives

- **A sidebar mode of the shared graph view:** one page, but it puts a VS Code surface into code the desktop app also uses.
- **A sidebar with its own widgets and Git code:** nothing shared has to change, but it drifts from the tab, as the first version did.
- **The branch panel and graph in the sidebar as well:** everything in one place, but too little width for the graph and too little height for the changes.
