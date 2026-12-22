# ADR-019: Run review logic in the page

Superseded by [ADR-027](../ADR-027-run-review-logic-in-the-page.md).

## Problem

Reviews ship in both products. The desktop app runs Git in its Rust host and never loads the TypeScript backend in `core-backend`; the VS Code extension runs only that TypeScript backend. Review behaviour placed in a backend would be written twice and drift. The desktop app also has a single window ([ADR-012](../ADR-012-generic-capabilities-belong-upstream.md); bones keeps one window per user), while reviewers want the review apart from the graph.

## Decision

- Review behaviour — the review model, placing comments on lines, sorting comments for a follow-up review, working out which commits a review covers, and export — is TypeScript in shared packages and runs in the page.
- Hosts provide only storage and Git reads: list, read, write, and delete review files, and answer small Git queries. Diffs and file contents reuse the existing `commitComparison` and `fullDiffContent` queries.
- Both apps show the Review view in place of the graph, with a button back to it: the desktop app in its one window, the VS Code extension in its one Commits tab.
- Everything is behind the `experimental.reviews` setting; with it off, no review code runs and no review file is touched.

## Rationale

- **One implementation:** the logic users notice is written and tested once, and only thin message handlers exist twice.
- **Testable without a host:** the sorting and anchoring are pure functions over text.
- **No engine work:** a view switch needs nothing new from bones, and the same view moves into a second window if bones ever offers one.

## Rejected alternatives

- **Review logic in each backend:** written in Rust and in TypeScript, kept equal by hand.
- **A second desktop window:** needs a multi-window capability in bones first, which belongs upstream and is a separate project.
- **A VS Code editor tab for each review:** allows several reviews side by side, but Commits then behaves differently in each product, and the review has no way back to the graph.
