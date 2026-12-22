# Native host

The desktop process. It embeds bones as a library, configures its services (web panels, single instance, upgrade, desktop registration, the development control channel), registers the AI setup module and `CommitsModule`, and gives the page to the web panel. The page file is read from beside the executable; saved state and the log resolve to the install-wide location so they survive updates. User settings are the exception: `SettingsStore` in `src/settings.rs` owns `~/.commits/settings.json` and replaces it atomically.

Code belongs here when it needs the operating system or owns process lifetime. Modules that need a repository and could stand alone belong in `crates/`; capabilities that need no repository belong in bones ([ADR-012](../../../docs/developer-guide/architecture/adr/ADR-012-generic-capabilities-belong-upstream.md)). Its components are listed in [Structure](../../../docs/developer-guide/architecture/structure.md#components-of-the-native-host).
