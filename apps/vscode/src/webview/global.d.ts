import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";
import type { RequestMessage } from "@an-dr/commits-core-protocol/types";
import type { WebViewState } from "@an-dr/commits-core-ui-widgets/webviewTypes";

/** What the VS Code webview page provides before its bundle runs. */
declare global {
  function acquireVsCodeApi(): {
    getState(): WebViewState | null;
    postMessage(message: RequestMessage): void;
    setState(state: WebViewState): void;
  };

  /** The strings webviewHtml.ts injects; the entries hand them to the widgets. */
  var l10n: LocalizedStrings;
}
