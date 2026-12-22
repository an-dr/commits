# Releasing the desktop app

Publishing a version, and trying the updater before you do. What an installed app does with a release is in [Updating](../../user-guide/updating.md). The VS Code extension's releases are described in [Continuous integration](ci.md).

## Publishing a release

Bump `apps/commits/host/Cargo.toml` and `UPGRADER_LAUNCHER_VERSION` in `.cargo/config.toml` together, set the `version` in `assets/agent-plugins/commits/plugin.json` to match, and move the [changelog](../../../CHANGELOG.md)'s Unreleased entries under the new version and date in the same commit. After that commit is on `main`, push the matching tag:

```sh
git tag v1.9.0
git push origin main v1.9.0
```

The [build workflow](../../../.github/workflows/build.yml) builds Linux x64, Windows x64 and Windows ARM64. [`cargo xtask package-release`](../../../xtask/README.md) produces `commits-<version>-<platform>.zip` and `commits-<platform>.json` for each platform: six assets total. It refuses a tag that does not match the app version. The ZIP contains the version folder's payload at its root, omits runtime state and logs, and preserves Linux executable permissions. Other pushes retain build artifacts without publishing a release.

## Trying the updater locally

Build and assemble with `npm run dist`. [Install](../../../scripts/install.ps1) installs files without registration. Set `app.updateManifestUrl` to a test manifest served over HTTPS and restart to exercise the updater. Set `COMMITS_INSTALL_DIR` to keep the experiment outside the normal installation, and `COMMITS_AI_HOME` to a folder that stands in for the home folder in which AI tools keep their skills. The [desktop integration](../../user-guide/desktop-integration.md) page describes registration separately.
