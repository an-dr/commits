import { startCommitsView } from "@an-dr/commits-core-ui-graph-view/main";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { setWebviewHost } from "@an-dr/commits-core-ui-widgets/utils/host";

/**
 * The VS Code entry point for the webview bundle.
 *
 * It installs the host strings and transport and then starts the view, which is why the
 * core exports a start function rather than building itself on import: a
 * different host installs a different transport before the same call.
 */
setLocalizedStrings(globalThis.l10n);
const api = acquireVsCodeApi();

setWebviewHost({
  postMessage: (message) => api.postMessage(message),
  getState: () => api.getState(),
  setState: (state) => api.setState(state),
  getStyleValue: (name) => document.documentElement.style.getPropertyValue(name)
});

startCommitsView();
