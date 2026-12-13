# Technical debt

| ID | Bug description | Source file | Test file |
| --- | --- | --- | --- |
| BUG-008 | Watching a repository registers recursively, so it also walks build output the event filter then discards: about 20 seconds and 5,921 directories for this repository on Linux, of which only 834 matter. It runs off the engine's thread, so nothing freezes, but it costs background time and inotify descriptors. Pruning ignored directories and watching the rest non-recursively would cut it about sevenfold, but a non-recursive watch misses directories created later unless one is added for each, and getting that wrong loses events silently. | `crates/watcher/src/lib.rs` | `crates/watcher/src/tests.rs` |

Resolved entries leave this file; their fixes are in the [changelog](../CHANGELOG.md) and the git history.

## To upstream

Work Commits carries that would serve any bones application. Each item belongs in bones under [ADR-003](adr/ADR-003-treat-vendored-bones-as-read-only-upstream.md); once bones ships it, Commits deletes its own copy.

| Item | Benefit to other bones projects | Commits source |
| --- | --- | --- |
| A file log sink, and a dialog for a failed `run`, in windowed release builds | Release apps without a console keep a log and can tell the user why startup failed | `apps/commits/host/src/diagnostics.rs`, `apps/commits/host/src/main.rs` (`report_fatal`) |
| Release packaging for apps using the upgrade module: version-payload ZIP, updater manifest with SHA-256, and a binary architecture check | Any self-updating app produces releases its installed copies accept, without writing its own packager | `xtask/src/package.rs` |
| Install from a built tree with the upgrade module's `version~instance` folders and pruning | Apps get a first install and side-by-side dev installs that match what the updater expects | `scripts/install.ps1` |
| Pruned recursive watching in `bones-kernel-watch` (BUG-008) | Every watcher user skips ignored directories instead of walking build output | `crates/watcher/src/lib.rs` |
