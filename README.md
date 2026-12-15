# Commits

A standalone desktop Git client for exploring and working with repositories on Windows and Linux. Commits is a native app powered by [bones](vendor/bones/README.md).

[![Build](https://github.com/an-dr/commits/actions/workflows/build.yml/badge.svg)](https://github.com/an-dr/commits/actions/workflows/build.yml) [![Latest release](https://img.shields.io/github/v/release/an-dr/commits)](https://github.com/an-dr/commits/releases/latest) [![MIT license](https://img.shields.io/github/license/an-dr/commits)](LICENSE) [![Powered by bones](https://img.shields.io/badge/powered%20by-bones-e8e2d4?labelColor=2b2b2b)](https://github.com/an-dr/bones) [![AI Level 3](https://ai-level.dev/badge/standard/3.svg)](https://ai-level.dev/level-3)

![Commits browsing the VS Code repository with branches, a commit graph, and changed files](docs/README/screenshot.png)

## Why Commits

Open a repository to browse its commit graph, inspect changes, and use Git actions in one place. The same repository builds a VS Code extension, [Commits – Git Graph](apps/vscode/README.md) ([Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=an-dr.commits)), from the same shared core and webview; the desktop app runs independently of VS Code.

This is an **AI-driven project**: AI tools help develop and maintain it. People are welcome to contribute with or without AI. **A human reviews every contribution** before it is accepted; contributors should understand and verify the changes they submit. See [Contributing](CONTRIBUTING.md) for the review process.

## Install

1. Download the ZIP for your platform from the [latest release](https://github.com/an-dr/commits/releases/latest): Windows x64, Windows ARM64, or Linux x64.
1. Extract it to a folder and run `commits-app.exe` on Windows or `commits-app` on Linux. On Linux, make the executable runnable if your extraction tool did not preserve its permissions (`chmod +x commits-app`).

## Quickstart

Choose a repository in the app. You can also pass a repository path when launching it from a terminal, for example `./commits-app /path/to/repository` on Linux or `.\commits-app.exe C:\path\to\repository` in PowerShell.

The release ZIP contains the app payload. To build a launcher and install the app from source, follow [Build from source](CONTRIBUTING.md#build-from-source). The installed app can register itself with the desktop and check for updates; [desktop integration](docs/desktop-integration.md) and [updating](docs/updating.md) explain those features.

## Features

- Browse commit history and switch between repositories.
- Inspect commits, changed files, and diffs with syntax highlighting; see [commit details](docs/commit-details.md).
- Commit or amend with a chosen author from the details area under the files.
- Work with branches and perform Git actions from the graph.
- Open a repository or a folder containing repositories from the command line.

## Configuration

Callers can use [command-line navigation](docs/command-line.md), [repository sources](docs/repository-sources.md), and [session themes](docs/themes.md). The [repository health contract](docs/repository-health.md) defines the verdicts shown beside the repository selector.

Adjust appearance, desktop behavior, and external tools through [settings](docs/settings.md).

## Documentation

The [documentation index](docs/index.md) links to architecture decisions, configuration, build and release details, and troubleshooting. The [changelog](CHANGELOG.md) lists what each version changed, and the [roadmap](ROADMAP.md) records product direction.

### Repository map

| Area | Purpose |
| --- | --- |
| [Desktop app](apps/commits/README.md) | Native Rust host, bones module, and webview |
| [Shared packages](packages/README.md) | Core logic and webview shell |
| [Native crates](crates/README.md) | Reusable operating system capabilities |

## Contributing

Bug reports, documentation improvements, tests, and code are welcome. Start with the [contribution guide](CONTRIBUTING.md), which covers setup, useful areas of the codebase, checks, and pull requests. You can browse [open issues](https://github.com/an-dr/commits/issues) or open an issue to discuss an idea before taking on a larger change.

## Credits

Commits is built on [neo-git-graph](https://github.com/asispts/neo-git-graph) by asispts.

## License and status

Commits is released under the [MIT license](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the exact upstream revision and dependency terms.

The project is under active development. Releases currently target Windows x64, Windows ARM64, and Linux x64; [CI](docs/ci.md) builds all three and runs tests on Linux x64 and Windows x64.
