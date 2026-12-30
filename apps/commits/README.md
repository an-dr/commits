# commits

The standalone desktop Git client: the shared webview running on the bones
engine with a native Rust backend rather than inside VS Code.

The parts divide by what they talk to. `host` is the native process — it owns the `bones-engine` `CommitsModule` backend, speaks to the operating system, and runs Git and repository work on background threads. `launcher` is the standalone entry-point binary linking only `bones-engine-lib-deployment`. `web` is the page and speaks to the DOM. `scripts` builds the web bundle and `page.html`.

The app is AI-friendly: its Install window adds skills to the user's AI coding tools, and the status pill in its main bar shows what an agent reports about its work in the open repository. [The AI use cases](../../docs/developer-guide/use-cases/ai.md) say what users reach with it, and the [AI support design](../../docs/developer-guide/design/ai-support.md) which part does what.

The File menu opens the repository selector, which lists recently opened
repositories. Settings opens the extension-compatible editor backed by
`~/.commits/settings.json`; desktop mode and light/dark theme choices occupy a
separate section of that document.

Everything here may depend on bones. Product logic that should also work in
VSCode Commits does not belong here; it belongs in `packages/`.
