# AI support

Decided in [ADR-012](../architecture/adr/ADR-012-generic-capabilities-belong-upstream.md) and [ADR-022](../architecture/adr/ADR-022-read-agent-progress-here-not-in-bones.md).

## Purpose

Installs skills into the user's AI coding tools, and shows the progress an agent reports. [The AI use cases](../use-cases/ai.md) say what users reach. Setting up the tools is bones' work: no code in this repository reads or writes a file of an AI tool or an `AGENTS.md`.

## Behaviour

**Setting up tools**

```mermaid
flowchart TB
  app["Desktop app"] --> module["bones ai module"]
  ext["VS Code extension"] --> command["bones-ai command"]
  module --> library["bones-ai library"]
  command --> library
  library --> files[("skills, AGENTS.md")]
```

- Skills are part of installing the desktop app: one window asks for both, and an updated app updates the skills it installed. Neither waits for the other, so one failing leaves the other done.
- The desktop app ships its plugins in the version folder and installs copies, so that a skill keeps working when the app is moved or removed.
- The extension changes nothing outside the workspace.
- Nothing Commits cannot prove it placed is changed or removed. bones keeps that proof beside each copy.

**Showing progress**

```mermaid
flowchart TB
  agent(["AI agent"]) --> report[("progress files")]
  report --> hosts["Desktop host,<br/>VS Code extension"]
  hosts --> reader["Report reader"]
  reader --> view["Status and<br/>progress view"]
```

Each host passes on the text of the report files, and one reader in the shared TypeScript says what they mean.

## Interfaces

| Part                          | Responsibility                                                                                                                                | Lives in                                                  |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Skills                        | What an agent is told about Commits, as Agent Plugins packages                                                                                | `assets/agent-plugins/`                                   |
| Setup                         | Placing, updating, checking, and removing skills                                                                                              | `vendor/bones/crates/bones-ai`                            |
| Transparent Agent             | The standard an agent follows to report its work, and the plugin that teaches it                                                              | `vendor/transparent-agent/`                               |
| Report reader                 | What the progress files say, and whether the agent went silent                                                                                | `packages/core-protocol`                                  |
| Install window                | Asking what to install where                                                                                                                  | `apps/commits`                                            |
| Status and progress view      | In the status pill of the main bar and the sidebar, what an agent reports; over the graph, its whole plan and decisions                       | `packages/core-ui-widgets`, `packages/core-ui-graph-view` |
| Workspace command, status bar | Installing for one workspace, through the command the extension ships; the same status in VS Code's status bar, which opens the progress view | `apps/vscode`                                             |
