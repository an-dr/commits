# ADR-022: Read agent progress here, not in bones

## Problem

Commits shows what an AI agent reports by the [Transparent Agent standard](../../../../vendor/transparent-agent/README.md). Reading such a report needs no repository, so the test of [ADR-012](ADR-012-generic-capabilities-belong-upstream.md) would put it into bones. But which standard agents follow is a choice of the product, and one read in bones is made for every product built on it.

## Decision

- Commits reads the report. bones installs the standard's plugin, as it would any other, and does not know what it is about.
- One reader in the shared TypeScript, `packages/core-protocol/src/agentReport.ts`, serves both products. A host only passes on the text of the files.
- The reader is tested against the schemas of the pinned standard.

## Rationale

- A change of the format needs a new pin and a change here, and no bones release.
- The VS Code extension shows progress on every platform, also where it ships no `bones-ai` command.
- Two hosts that each read the format would drift apart.

## Rejected alternatives

- **A reader in bones.** See the problem.
- **A reader in each host**, in Rust and in Node. The page needs the result in both cases, so one of them would be a copy.
- **A reader shipped by the standard.** It is the better place once a second product needs one.
