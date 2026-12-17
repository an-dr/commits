import type { AskedView } from "@an-dr/commits-core-protocol/types";
import * as vscode from "vscode";

import { SHOW_PROGRESS_COMMAND } from "@/ai/agentStatusItem";
import { EXTENSION_ID, EXTENSION_NAME, getCommandId } from "@/constant/const";
import {
  attachGraphSurface,
  type GraphServices,
  type GraphSurface,
  graphWebviewOptions
} from "@/extension/graphSurface";
import { buildExtensionUri } from "@/host/hostPaths";
import { registerSidebar } from "@/sidebar/sidebarView";

/**
 * Registers the graph's editor tab, opened by the View command, and the
 * source-control sidebar behind the Commits icon in the Activity Bar.
 */
export function registerGraphViews(ctx: vscode.ExtensionContext, services: GraphServices) {
  let tab: vscode.WebviewPanel | undefined;
  let surface: GraphSurface | undefined;

  function openTab() {
    if (tab) {
      tab.reveal(vscode.window.activeTextEditor?.viewColumn);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      EXTENSION_ID,
      EXTENSION_NAME,
      vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One,
      // A review open in the tab keeps its page, half-typed comments included,
      // while the user looks at another editor.
      { ...graphWebviewOptions(ctx.extensionPath), retainContextWhenHidden: true }
    );
    panel.iconPath = tabIcon(ctx.extensionPath);
    tab = panel;
    panel.onDidDispose(() => {
      tab = undefined;
      surface = undefined;
    });
    surface = attachGraphSurface(
      {
        webview: panel.webview,
        get visible() {
          return panel.visible;
        },
        onDidChangeVisibility: (listener) => panel.onDidChangeViewState(listener),
        onDidDispose: (listener) => panel.onDidDispose(listener)
      },
      services
    );
  }

  function showInTab(asked: AskedView) {
    openTab();
    surface?.show(asked);
  }

  return [
    vscode.commands.registerCommand(getCommandId("view"), openTab),
    vscode.commands.registerCommand(getCommandId("openInTab"), openTab),
    vscode.commands.registerCommand(getCommandId(SHOW_PROGRESS_COMMAND), () =>
      showInTab({ view: "progress" })
    ),
    ...registerSidebar(services, showInTab)
  ];
}

/** The simplified Commits logo, drawn for light and for dark themes. */
function tabIcon(extensionPath: string) {
  return {
    light: buildExtensionUri(extensionPath, "resources", "webview-icon-light.svg"),
    dark: buildExtensionUri(extensionPath, "resources", "webview-icon-dark.svg")
  };
}
