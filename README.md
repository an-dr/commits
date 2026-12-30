# Commits

A standalone, **AI-friendly** desktop Git client for exploring and working with repositories on Windows and Linux: it teaches your AI coding tools to handle its code reviews, and shows what an agent is doing in your repository. Commits is a native app powered by [bones](https://github.com/an-dr/bones).

[![Build](https://github.com/an-dr/commits/actions/workflows/build.yml/badge.svg)](https://github.com/an-dr/commits/actions/workflows/build.yml) [![Latest release](https://img.shields.io/github/v/release/an-dr/commits)](https://github.com/an-dr/commits/releases/latest) [![MIT license](https://img.shields.io/github/license/an-dr/commits)](LICENSE) [![Powered by bones](https://img.shields.io/badge/powered%20by-bones-e8e2d4?labelColor=2b2b2b)](https://github.com/an-dr/bones) [![AI Level 3](https://ai-level.dev/badge/standard/3.svg)](https://ai-level.dev/level-3) [![Supports Transparent Agent](https://img.shields.io/badge/supports-transparent_agent-2f7fd6?logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxNiAxNiI%2BPHBhdGggZmlsbD0iI2ZmZiIgZD0iTTggMGwxLjkgNi4xTDE2IDhsLTYuMSAxLjlMOCAxNmwtMS45LTYuMUwwIDhsNi4xLTEuOXoiLz48L3N2Zz4%3D)](https://github.com/an-dr/transparent-agent)

![Commits browsing the VS Code repository with branches, a commit graph, and changed files](docs/README/screenshot.png)

## Works with AI agents

Commits works with the AI coding tools you already use: Claude Code, Codex, GitHub Copilot CLI, Antigravity, and DeepSeek Harness. It calls no language model itself and needs no account or key.

- **Agents that know your reviews.** Ask your agent to fix a code review, and it resolves each comment with a reply that says what changed. Or have it write the review, and decide on each finding in Commits. The verdict stays yours.
- **Set up by the installer.** The Install window finds the AI tools on your computer and adds the skills to the ones you tick. Updating Commits updates the skills, and one you edited is kept.
- **You see what the agent does.** A star in the main bar shows how far the agent is in its plan: blue while it works, amber when it has a question or a problem. A click opens the progress view: what is done, what happens now, what comes next, and what the agent decided on its own. Any agent can report this way, through the open [Transparent Agent](vendor/transparent-agent/README.md) standard.
- **One workspace, nothing else.** The [VS Code extension](apps/vscode/README.md#works-with-ai-agents) puts the skills into the workspace and its `AGENTS.md`, and leaves the rest of the computer alone.

![The progress view of Commits showing an agent working through a plan with a Follow current toggle, step status badges, dated decisions, and an extension workflow](docs/README/ai-progress-flow.png)

[What you can do with it](docs/developer-guide/use-cases/ai.md) · [The skills](assets/agent-plugins/README.md)

## Why Commits

Open a repository to browse its commit graph, inspect changes, and use Git actions in one place. The same repository builds a VS Code extension, [Commits – Git Graph](apps/vscode/README.md) ([Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=an-dr.commits)), from the same shared core and webview; the desktop app runs independently of VS Code.

This is an **AI-driven project**: AI tools help develop and maintain it. People are welcome to contribute with or without AI. **A human reviews every contribution** before it is accepted; contributors should understand and verify the changes they submit. See [Contributing](CONTRIBUTING.md) for the review process.

## Install

1. Download the ZIP for your platform from the [latest release](https://github.com/an-dr/commits/releases/latest): Windows x64, Windows ARM64, or Linux x64.
1. Extract it to a folder and run `commits-app.exe` on Windows or `commits-app` on Linux. On Linux, make the executable runnable if your extraction tool did not preserve its permissions (`chmod +x commits-app`).

## Quickstart

Choose a repository in the app. You can also pass a repository path when launching it from a terminal, for example `./commits-app /path/to/repository` on Linux or `.\commits-app.exe C:\path\to\repository` in PowerShell.

The release ZIP contains the app payload. To install the app for your user account, with the AI skills you choose, open **Help → Install…**. To build a launcher and install the app from source, follow [Build from source](CONTRIBUTING.md#build-from-source). The installed app can register itself with the desktop and check for updates; [desktop integration](docs/user-guide/desktop-integration.md) and [updating](docs/user-guide/updating.md) explain those features.

## Features

- Review changes with comments on the lines, alone or with [an AI agent](#works-with-ai-agents); see [reviews](docs/developer-guide/use-cases/reviews.md).
- Browse commit history and switch between repositories.
- Inspect commits, changed files, and diffs with syntax highlighting; see [commit details](docs/user-guide/commit-details.md).
- Commit or amend with a chosen author from the details area under the files.
- Work with branches and perform Git actions from the graph.
- Open a repository or a folder containing repositories from the command line.

## Configuration

Callers can use [command-line navigation](docs/user-guide/reference/command-line.md), [repository sources](docs/user-guide/reference/repository-sources.md), and [session themes](docs/user-guide/reference/themes.md). The [repository health contract](docs/user-guide/reference/repository-health.md) defines the verdicts shown beside the repository selector.

Adjust appearance, desktop behavior, and external tools through [settings](docs/user-guide/reference/settings.md).

### Commit sizes

The Diff column marks each commit S, M, L, or XL by its changed lines, as a hint of how hard it is to review. The defaults come from published review guidance:

| Size | Changed lines | Why                                                                                                                                                                                          |
| ---- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S    | up to 100     | "100 lines is usually a reasonable size" for a change ([Google Engineering Practices](https://google.github.io/eng-practices/review/developer/small-cls.html))                               |
| M    | up to 400     | Review "no more than 200 to 400 lines of code at a time" ([SmartBear's study of a Cisco team](https://smartbear.com/learn/code-review/best-practices-for-peer-code-review/), a vendor study) |
| L    | up to 1000    | Past 400 lines "the ability to find defects diminishes" (same study)                                                                                                                         |
| XL   | above 1000    | "1000 lines is usually too large" (Google Engineering Practices)                                                                                                                             |

Lines are a rough measure: a change spread over many files is harder to review than its count says. The `commits.repository.commits.diffSize.*` [settings](docs/user-guide/reference/settings.md) change the limits.

## Documentation

The [documentation index](docs/index.md) links to architecture decisions, configuration, build and release details, and troubleshooting. The [changelog](CHANGELOG.md) lists what each version changed, and the [roadmap](docs/developer-guide/roadmap.md) records product direction.

### Repository map

| Area                                            | Purpose                                     |
| ----------------------------------------------- | ------------------------------------------- |
| [Desktop app](apps/commits/README.md)           | Native Rust host, bones module, and webview |
| [Shared packages](packages/README.md)           | Core logic and webview shell                |
| [Native crates](crates/README.md)               | Reusable operating system capabilities      |
| [Agent plugins](assets/agent-plugins/README.md) | The AI skills Commits ships to its users    |

## Contributing

Bug reports, documentation improvements, tests, and code are welcome. Start with the [contribution guide](CONTRIBUTING.md), which covers setup, useful areas of the codebase, checks, and pull requests. You can browse [open issues](https://github.com/an-dr/commits/issues) or open an issue to discuss an idea before taking on a larger change.

## Credits

Commits is built on [neo-git-graph](https://github.com/asispts/neo-git-graph) by asispts.

## License and status

Commits is released under the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the exact upstream revision and dependency terms.

The project is under active development. Releases currently target Windows x64, Windows ARM64, and Linux x64; [CI](docs/developer-guide/contributing/ci.md) builds all three and runs tests on Linux x64 and Windows x64.
