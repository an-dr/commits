# ADR-000: Derive Commits from the MIT-licensed neo-git-graph

Supersedes [ADR-VSC-001](archived/ADR-VSC-001-mit-fork-provenance.md).

This is the first decision of the project, numbered `000` because it came before the others and holds for both products.

## Problem

The first Commits extension, `an-dr-commits`, cannot be the base of anything distributed: part of its code comes from Git Graph versions released after that project left the MIT license.

## Decision

- Commits derives from the MIT-licensed [neo-git-graph](https://github.com/asispts/neo-git-graph). This holds for the VS Code extension and for the shared packages, which the desktop app uses too.
- The upstream license and notice are kept with the derived code. The [third-party notices](../../../../THIRD_PARTY_NOTICES.md) name the exact revision.
- No code comes from Git Graph versions released after its MIT era, or from the parts of `an-dr-commits` derived from them.
- The extension has its own ID, commands, settings names, and virtual-document scheme.

## Rationale

neo-git-graph provides the graph, repository selection, commit details, and Git actions, under a license whose origin can be checked. Names of its own let the extension run beside neo-git-graph without collisions.

## Rejected alternatives

- **Reuse the source of `an-dr-commits`:** its origin rules out distribution.
- **Use the current vscode-git-graph source:** its license is not MIT.
- **Write the graph from scratch:** it would have delayed a comparable result substantially.
