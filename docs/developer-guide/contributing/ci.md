# Continuous integration

Every platform builds inside one Docker image, [`ci/Dockerfile`](../../../ci/Dockerfile), so a build on this machine and a build on GitHub Actions run the same tools in the same versions. The image is Ubuntu 24.04 with Node, Rust, the GTK/WebKit libraries the Linux app links, and a cross-compiler for both Windows targets. Build orchestration uses Cargo and does not require PowerShell.

## Running a build locally

```sh
scripts/ci-docker.sh linux-x64        # or windows-x64, windows-arm64
```

It builds the image, then runs [`cargo xtask ci --platform <platform>`](../../../xtask/README.md) in a container with the repository mounted at `/work`, as your own user so every file it writes stays yours. The task installs the npm packages, builds the page and the host executables, runs the checks and tests (Linux only, see below), assembles `dist/app`, and packages the release ZIP and manifest into `release/`.

A second argument names a release tag, exactly as CI passes it:

```sh
scripts/ci-docker.sh windows-x64 v1.8.0
```

Downloads that are the same on every run — the cargo registry and the Windows SDK — are cached under `~/.cache/commits-ci` (override with `COMMITS_CI_CACHE`). A build starts by removing `dist/app`'s current version folder, because the three platforms assemble into the same place and a leftover Linux binary must never end up in a Windows zip.

## Windows from Linux

The Windows executables are cross-compiled with [cargo-xwin](https://github.com/rust-cross/cargo-xwin), which downloads the Microsoft C runtime and Windows SDK headers and libraries and compiles with clang. Downloading them means accepting Microsoft's license for them; the build does that by setting `XWIN_ACCEPT_LICENSE=1`.

Two details of the image exist only for this:

- **clang 19, not Ubuntu's default 18.** clang 18's built-in `__prefetch` conflicts with the SDK's `intrin.h` on arm64, and `zstd-sys` stops there.
- **A `clang` wrapper,** [`ci/clang-wrapper`](../../../ci/clang-wrapper). cargo-xwin passes MSVC-style include flags (`/imsvc DIR`) to every C compiler, and `ring` builds Windows arm64 with plain clang, which rejects them. The wrapper rewrites that flag to `-isystem DIR` when called as `clang`, and passes everything through when called as `clang-cl`.

## Tests

The JavaScript and Rust tests, the VS Code extension's included, run in the `linux-x64` container. A Windows binary cannot run in a Linux container, so the cross-compiled builds are compiled but not executed there. One job outside Docker covers that gap: on a `windows-latest` runner it runs `cargo test --workspace` natively, so Windows-only code is still exercised on every push.

## The workflow

[`.github/workflows/build.yml`](../../../.github/workflows/build.yml) has three jobs:

| Job             | Runs on                                                  | Does                                                                                            |
| --------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `build`         | `ubuntu-latest`, once per platform                       | `scripts/ci-docker.sh <platform> <tag>` and uploads `release/`                                  |
| `windows-tests` | `windows-latest`                                         | `cargo test --workspace`                                                                        |
| `release`       | `ubuntu-latest`, `v[0-9]*` tags only (never `vscode-v*`) | publishes the three zips and manifests; see [`releasing.md`](releasing.md#publishing-a-release) |

## The VS Code extension

[`.github/workflows/vscode.yml`](../../../.github/workflows/vscode.yml) covers the extension in `apps/vscode`. It runs on pushes and pull requests that touch the extension, the shared `packages/`, the shared core in `crates/`, the settings catalog, or `xtask/`, and on `vscode-v<version>` tags. It needs no Docker image.

One `.vsix` carries the `bones-ai` command for Windows x64, Windows arm64, and Linux x64, about 1 MB each. Linux uses musl, so the command runs on any distribution. `--commands prebuilt` refuses to package when one is missing. On another platform the extension works without adding AI support to a workspace.

| Job          | Runs on                                                 | Does                                                                                                                                                                                                                |
| ------------ | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-command` | `ubuntu-latest` and `windows-latest`, once per platform | `cargo xtask dist --part vscode-ai --target <triple>` and uploads the `bones-ai` command it built                                                                                                                   |
| `build`      | `ubuntu-latest`                                         | `cargo xtask test --part vscode`, the extension's integration tests in VS Code under `xvfb-run`, then `cargo xtask dist --part vscode --commands prebuilt`, and uploads the `.vsix`                                 |
| `release`    | `ubuntu-latest`, `vscode-v*` tags only                  | checks that the tag matches `apps/vscode/package.json`, takes the notes from `apps/vscode/CHANGELOG.md`, publishes the `.vsix` as a GitHub release that is not marked latest, then to each store whose token is set |

The two tag series never cross: `build.yml` takes only `v[0-9]*` tags and `vscode.yml` only `vscode-v*`. An extension release is never marked latest because installed copies of the desktop app look for updates in `releases/latest`. The same job publishes the `.vsix` to the stores whose token is set as a repository secret, and skips the others:

| Secret     | Store                                                                                       | Token                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `VSCE_PAT` | [Visual Studio Marketplace](https://marketplace.visualstudio.com/manage), publisher `an-dr` | Azure DevOps personal access token, organization "All accessible organizations", scope Marketplace → Manage |
| `OVSX_PAT` | [Open VSX](https://open-vsx.org), namespace `an-dr`                                         | Open VSX access token                                                                                       |

Both stores refuse a version they already have, so every release needs a new version in `apps/vscode/package.json`, and re-running a published tag fails at the publish step.
