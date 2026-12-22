# ADR-027: Run review logic in the page

Supersedes [ADR-019](archived/ADR-019-run-review-logic-in-the-page.md), which kept reviews behind an experimental setting that no longer exists.

## Problem

Reviews ship in both products. The desktop app answers the page from its Rust host, the VS Code extension from TypeScript, so review behaviour placed in a host is written twice and drifts. The desktop app also has a single window ([ADR-012](ADR-012-generic-capabilities-belong-upstream.md); bones keeps one window per user), while reviewers want the review apart from the graph.

## Decision

- Review behaviour is TypeScript in shared packages and runs in the page: the review model, placing comments on lines, sorting comments for a follow-up review, working out which commits a review covers, and export.
- Hosts provide only storage and Git reads: they list, read, write, and delete review files, and answer small Git queries. Diffs and file contents use the same queries as the rest of the page.
- Both products show a review in place of the graph, with a button back to it: the desktop app in its one window, the extension in its one Commits tab.

## Rationale

- **One implementation:** the logic users notice is written and tested once; only thin message handlers exist twice.
- **Testable without a host:** sorting and anchoring are pure functions over text.
- **No engine work:** a view switch needs nothing from bones, and the same view moves into a second window if bones ever offers one.

## Rejected alternatives

- **Review logic in each host:** written in Rust and in TypeScript, and kept equal by hand.
- **A second desktop window:** needs a capability in bones first.
- **An editor tab for each review in VS Code:** several reviews side by side, but the two products then behave differently, and the review has no way back to the graph.
