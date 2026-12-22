# Agent plugins

**These are files Commits ships, not a setup for this repository.** The products install them in their users' AI tools; an agent working on Commits itself does not need them.

They are [Agent Plugins](https://agent-plugins.org/) 1.0.0 packages, one folder per plugin, with a `plugin.json` and skills.

| Plugin                         | For                                          | Holds                                                                                          |
| ------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [commits](commits/plugin.json) | an agent in any repository opened in Commits | the `commits-app` skill: act on a code review, write one, and show the user a commit or branch |

Both products install it together with the [`transparent-agent`](../../vendor/transparent-agent/README.md) plugin, which teaches an agent to report its progress: the desktop app through its [Install window](../../docs/user-guide/desktop-integration.md#the-install-window), the VS Code extension through its workspace command.

## Install by hand

From the repository root, with Rust installed, for one AI tool (`claude`, `codex`, `copilot`, `antigravity`, or `deepseek`):

```sh
cargo run --manifest-path vendor/bones/Cargo.toml -p bones-ai -- install --plugin "$PWD/assets/agent-plugins/commits" --target claude
```

Run it again to update. The [bones-ai guide](../../vendor/bones/docs/user-guide/ai/setup.md) lists the other operations. A client that only reads skills takes a copy of `skills/<name>/`.

## Changing them

- `cargo xtask test -p xtask` installs every plugin into an empty folder and checks the result, so a plugin no tool would load fails there.
- The example in [review-format.md](commits/skills/commits-app/references/review-format.md) is parsed by a test in `packages/core-review`. The format itself is defined in `packages/core-protocol/src/review.ts`.
- A plugin's `version` follows the desktop app's.
- Skills say what an agent would otherwise get wrong, and link to `docs/` for the rest. `commits` is copied out of this repository, so it links to nothing here.
