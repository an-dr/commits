import * as vscode from "vscode";

import { EXTENSION_ID, EXTENSION_NAME, getCommandId } from "@/constant/const";
import { attachGraphSurface, GraphServices, graphWebviewOptions } from "@/extension/graphSurface";
import { buildExtensionUri } from "@/host/hostPaths";
import { registerSidebar } from "@/sidebar/sidebarView";

/**
 * Registers the graph's editor tab, opened by the View command, and the
 * source-control sidebar behind the Commits icon in the Activity Bar.
 */
export function registerGraphViews(ctx: vscode.ExtensionContext, services: GraphServices) {
  let tab: vscode.WebviewPanel | undefined;
  const reviewTabs = new Map<string, vscode.WebviewPanel>();
  // The graph's services also open reviews, so each surface can ask for a tab.
  const surfaceServices: GraphServices = { ...services, openReviewTab };

  /** Opens one review in its own editor tab, or brings its tab forward. */
  function openReviewTab(repo: string, reviewId: string, draft?: string) {
    const existing = reviewTabs.get(reviewId);
    if (existing) {
      existing.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      EXTENSION_ID + ".review",
      vscode.l10n.t("Review"),
      vscode.ViewColumn.Active,
      { ...graphWebviewOptions(ctx.extensionPath), retainContextWhenHidden: true }
    );
    panel.iconPath = tabIcon(ctx.extensionPath);
    reviewTabs.set(reviewId, panel);
    panel.onDidDispose(() => reviewTabs.delete(reviewId));
    attachGraphSurface(
      {
        webview: panel.webview,
        get visible() {
          return panel.visible;
        },
        onDidChangeVisibility: (listener) => panel.onDidChangeViewState(listener),
        onDidDispose: (listener) => panel.onDidDispose(listener)
      },
      surfaceServices,
      "graph",
      { repo, reviewId, ...(draft === undefined ? {} : { draft }) }
    );
  }

  function openTab() {
    if (tab) {
      tab.reveal(vscode.window.activeTextEditor?.viewColumn);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      EXTENSION_ID,
      EXTENSION_NAME,
      vscode.window.activeTextEditor?.viewColumn ?? vscode.ViewColumn.One,
      graphWebviewOptions(ctx.extensionPath)
    );
    panel.iconPath = tabIcon(ctx.extensionPath);
    tab = panel;
    panel.onDidDispose(() => {
      tab = undefined;
    });
    attachGraphSurface(
      {
        webview: panel.webview,
        get visible() {
          return panel.visible;
        },
        onDidChangeVisibility: (listener) => panel.onDidChangeViewState(listener),
        onDidDispose: (listener) => panel.onDidDispose(listener)
      },
      surfaceServices
    );
  }

  return [
    vscode.commands.registerCommand(getCommandId("view"), openTab),
    vscode.commands.registerCommand(getCommandId("openInTab"), openTab),
    ...registerSidebar(surfaceServices)
  ];
}

/** The simplified Commits logo, drawn for light and for dark themes. */
function tabIcon(extensionPath: string) {
  return {
    light: buildExtensionUri(extensionPath, "resources", "webview-icon-light.svg"),
    dark: buildExtensionUri(extensionPath, "resources", "webview-icon-dark.svg")
  };
}
