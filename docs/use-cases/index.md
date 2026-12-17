# Use cases

A use case is one goal someone reaches with Commits and what they observe when it worked. Use cases say what must keep working; [architecture](../architecture.md) and the ADRs say how. A change that breaks a use case is a breaking change.

Each use case has these fields:

- **Actor**: who acts.
- **Goal**: what they want, and why when it is not obvious.
- **Flow**: the steps, as the actions they take in the app.
- **Success**: what they observe when it worked.

Identifiers (`UC-<AREA>-<NN>`) stay when a use case is reworded or moved, and are never reused.

## Actors

- **Reviewer**: reads someone's change in Commits, records comments on it, and gives a verdict.
- **Author**: works on the reviewed change and receives the comments, outside Commits or by reading the review in Commits.
- **Developer**: works on repositories with AI coding tools, and follows what they do in Commits.

## Areas

| Area                  | Code  | Covers                                                                 |
| --------------------- | ----- | ---------------------------------------------------------------------- |
| [Reviews](reviews.md) | `REV` | Reviewing changes, commenting, and returning to reviews (experimental) |
| [AI](ai.md)           | `AI`  | Teaching AI tools to work with Commits, and following an agent's work  |
