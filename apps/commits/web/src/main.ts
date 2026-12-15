import type { RequestMessage, ResponseMessage } from "@an-dr/commits-core-protocol/types";

import "@an-dr/commits-webview-shell/assets/main.css";
import "@an-dr/commits-webview-shell/assets/dropdown.css";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import { buildGraphShell } from "@an-dr/commits-webview-shell/shell";
import { commitsIconLarge, commitsIconSmall } from "@an-dr/commits-webview-shell";
import { DEFAULT_SETTINGS, type SettingsDocument } from "./settings-schema";
import { toolbarIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";
import "./standalone-theme.css";
import "./integration.css";
import { ChangelogDialog } from "./changelog";
import { CredentialPrompts, credentialPromptHost } from "./credential-prompts";
import { createViewState } from "./settings";
import { SettingsEditor } from "./settings-editor";
import { createAppearanceController } from "./themes";
import { wireIntegration } from "./integration";
import type { WebViewState } from "@an-dr/commits-core-ui-widgets/webviewTypes";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";

const STATE_KEY = "commits.webview.state";
/** Where the view state lived before; read once so an upgrade keeps it. */
const LEGACY_STATE_KEY = "commits.mit-webview.state";

type StandaloneMessage =
  | {
      command:
        | "standaloneReady"
        | "standaloneViewReady"
        | "standaloneChooseRepository"
        | "standaloneCloneCommitsRepo"
        | "standaloneOpenCommitsRepo"
        | "standaloneOpenCommitsRepoFolder"
        | "standaloneStartUpdate"
        | "standaloneInstall"
        | "standaloneRegister"
        | "standaloneUnregister";
    }
  | { command: "standaloneOpenRepository"; path: string }
  | { command: "credentialResponse"; id: string; value: string }
  | { command: "githubSignIn"; id: string }
  | { command: "standaloneSaveSettings"; requestId: number; settings: SettingsDocument };

interface StandaloneResponse {
  command:
    | "standaloneRepositoryRequired"
    | "standaloneRecentRepositories"
    | "standaloneSettings"
    | "standaloneSettingsSaved"
    | "standaloneCommitsRepoStatus"
    | "standaloneUpdateStatus"
    | "standaloneInstallStatus"
    | "standaloneCredentialPrompt"
    | "githubSignIn";
  recent?: readonly string[];
  lastActive?: string;
  settings?: SettingsDocument;
  error?: string;
  requestId?: number;
  exists?: boolean;
  id?: string;
  kind?: string;
  message?: string;
  available?: boolean;
  version?: string;
  ready?: boolean;
  status?: "hidden" | "ready" | "staged" | "done";
  registration?: "none" | "registered" | "unregistered";
  /** `githubSignIn` only: the askpass prompt this sign-in is answering. */
  promptId?: string;
  signInStatus?: "code" | "done" | "error";
  userCode?: string;
  verificationUri?: string;
}

declare global {
  interface Window {
    ipc: { postMessage(message: string): void };
  }
}


async function boot(): Promise<void> {
  const translate = (message: string) => message;
  setLocalizedStrings(createLocalizedStrings(translate));
  document.body.innerHTML =
    `${titlebarHtml()}${buildGraphShell(translate)}${repositoryOverlayHtml()}${credentialPromptHtml()}${aboutDialogHtml()}`;
  document.getElementById("standaloneTitlebarMenuSlot")!.innerHTML = appMenuHtml();
  const openInBtn = document.getElementById("openInBtn");
  if (openInBtn !== null) {
    document.getElementById("standaloneTitlebarToolsSlot")!.append(openInBtn);
  }
  document.body.classList.add("hasStandaloneTitlebar");
  wireTitlebar();

  let settingsSettled = false;
  let resolveSettings = (_settings: SettingsDocument): void => undefined;
  const settingsReady = new Promise<SettingsDocument>((resolve) => { resolveSettings = resolve; });
  const finishSettings = (settings: SettingsDocument): void => {
    if (settingsSettled) return;
    settingsSettled = true;
    window.clearTimeout(settingsTimeout);
    const button = document.getElementById("standaloneSettingsButton") as HTMLButtonElement | null;
    if (button !== null) button.disabled = false;
    resolveSettings(settings);
  };
  const settingsTimeout = window.setTimeout(() => finishSettings(DEFAULT_SETTINGS), 2_000);
  let activeSettings = DEFAULT_SETTINGS;
  let loadSettingsError = "";
  let nextSettingsRequestId = 1;
  let settingsEditor: SettingsEditor;
  const appearance = createAppearanceController();
  wireIntegration(appearance);
  // Set once startCommitsView's module resolves below; applies a saved
  // settings change to the already-built graph view without reopening it.
  let applyLiveSettings: (() => void) | null = null;

  window.addEventListener("bones-message", (event) => {
    try {
      const data = JSON.parse((event as CustomEvent<string>).detail) as ResponseMessage | StandaloneResponse;
      if (data.command === "standaloneRepositoryRequired") {
        rememberRecentRepositories(data.recent ?? [], data.lastActive ?? "");
        showRepositoryOverlay(data.error ?? "");
      } else if (data.command === "standaloneRecentRepositories") {
        rememberRecentRepositories(data.recent ?? [], data.lastActive ?? "");
      } else if (data.command === "loadRepos" && Object.keys(data.repos).length > 0) {
        hideRepositoryOverlay();
      } else if (data.command === "standaloneSettings") {
        activeSettings = data.settings ?? DEFAULT_SETTINGS;
        loadSettingsError = data.error ?? "";
        finishSettings(activeSettings);
      } else if (data.command === "standaloneSettingsSaved") {
        activeSettings = data.settings ?? activeSettings;
        if (!data.error) {
          appearance.update(activeSettings);
          globalThis.viewState = createViewState(activeSettings);
          document.body.classList.toggle("newGraphVisual", Boolean(globalThis.viewState.experimentalNewGraphVisual));
          applyLiveSettings?.();
        }
        settingsEditor.finishSave(activeSettings, data.error ?? "");
      } else if (data.command === "standaloneCommitsRepoStatus") {
        updateCommitsRepoStatus(data.exists === true, data.message ?? "");
      } else if (data.command === "standaloneUpdateStatus") {
        updateUpdateStatus(data.available === true, data.version ?? "", data.ready === true, data.message ?? "");
      } else if (data.command === "standaloneInstallStatus") {
        updateInstallStatus(data.status ?? "hidden", data.registration ?? "none", data.version ?? "", data.message ?? "");
      } else if (data.command === "standaloneCredentialPrompt") {
        credentialPrompts.receive(data.id ?? "", data.message ?? "");
      } else if (data.command === "githubSignIn") {
        handleGithubSignIn(
          data.promptId ?? "", data.signInStatus ?? "error",
          data.userCode ?? "", data.verificationUri ?? "", data.message ?? "",
        );
      }
      window.dispatchEvent(new MessageEvent("message", { data }));
    } catch {
      console.warn("Ignored malformed Bones page message");
    }
  });

  wireAppMenu();
  wireRepositoryOverlay();
  wireCredentialPrompt();
  settingsEditor = new SettingsEditor(
    (settings) => {
      post({ command: "standaloneSaveSettings", requestId: nextSettingsRequestId++, settings });
    },
    (key) => {
      post({ command: "copyToClipboard", type: "settingsKey", data: key });
    },
  );
  document.getElementById("standaloneSettingsButton")!.addEventListener("click", () => {
    settingsEditor.open(activeSettings, loadSettingsError);
  });
  document.getElementById("standaloneTitlebarSettings")!.addEventListener("click", () => {
    settingsEditor.open(activeSettings, loadSettingsError);
  });
  document.getElementById("standaloneTitlebarUpdate")!.addEventListener("click", () => {
    post({ command: "standaloneStartUpdate" });
  });

  // Request settings before the shared view reads its global view state.
  post({ command: "standaloneReady" });
  const initialSettings = await settingsReady;
  appearance.update(initialSettings);
  globalThis.viewState = createViewState(initialSettings);
  document.body.classList.toggle("newGraphVisual", Boolean(globalThis.viewState.experimentalNewGraphVisual));
  // The shared graph reads viewState while its module is evaluated, so these
  // imports must not begin until the settings-backed global exists.
  const [{ setWebviewHost }, { startCommitsView, applyLiveSettings: applyLive }] = await Promise.all([
    import("@an-dr/commits-core-ui-widgets/utils/host"),
    import("@an-dr/commits-core-ui-graph-view/main"),
  ]);
  setWebviewHost({
    postMessage: (message: RequestMessage) => {
      // The shared view asks its host to open settings; here the host is this
      // page, so the request is answered rather than forwarded.
      if (message.command === "openExtensionSettings") {
        settingsEditor.open(activeSettings, loadSettingsError);
        return;
      }
      // Settings are this page's to save; the column chooser writes one.
      if (message.command === "setColumnVisibility") {
        const core = { ...activeSettings.core, "repository.commits.columnVisibility": message.visibility };
        post({
          command: "standaloneSaveSettings",
          requestId: nextSettingsRequestId++,
          settings: { ...activeSettings, core },
        });
        return;
      }
      post(message);
    },
    getState: () => readState(),
    setState: (state) => writeState(state),
    getStyleValue: (name) => getComputedStyle(document.documentElement).getPropertyValue(name),
  });
  startCommitsView();
  applyLiveSettings = applyLive;
  post({ command: "standaloneViewReady" });
}

function titlebarHtml(): string {
  return `<header id="standaloneTitlebar" role="banner">
    <div id="standaloneTitlebarLeft">
      <span id="standaloneTitlebarIcon" title="Commits">${commitsIconSmall(18)}</span>
      <div id="standaloneTitlebarMenuSlot"></div>
      <div class="standaloneMenu" id="standaloneToolsMenu">
        <button type="button" id="standaloneToolsMenuBtn" class="titlebarMenuBtn" aria-haspopup="true" aria-expanded="false">Tools</button>
        <ul class="standaloneMenuList" id="standaloneToolsMenuList" hidden></ul>
      </div>
      <div class="standaloneMenu" id="standaloneHelpMenu">
        <button type="button" id="standaloneHelpMenuBtn" class="titlebarMenuBtn" aria-haspopup="true" aria-expanded="false">Help</button>
        <ul class="standaloneMenuList" id="standaloneHelpMenuList" hidden>
          <li><button type="button" id="standaloneMenuCloneCommitsRepo">Clone Commits Repo</button></li>
          <li><button type="button" id="standaloneMenuOpenCommitsRepo" disabled>Open Commits Repo</button></li>
          <li><button type="button" id="standaloneMenuOpenCommitsRepoFolder" disabled>Open Commits Repo Folder</button></li>
          <li class="standaloneMenuSeparator" role="separator"></li>
          <li><button type="button" id="standaloneMenuInstall" hidden>Install and register</button></li>
          <li><button type="button" id="standaloneMenuRegister" hidden></button></li>
          <li><button type="button" id="standaloneMenuUpdate" hidden></button></li>
          <li class="standaloneMenuSeparator" role="separator"></li>
          <li><button type="button" id="standaloneTitlebarVscodeMarketplace">VS Code Extension</button></li>
          <li><button type="button" id="standaloneTitlebarChangelog">Changelog</button></li>
          <li><button type="button" id="standaloneTitlebarAbout">About Commits</button></li>
        </ul>
      </div>
    </div>
    <div id="standaloneTitlebarDrag"></div>
    <div id="standaloneTitlebarRight">
      <div id="standaloneTitlebarToolsSlot"></div>
      <button type="button" id="standaloneTitlebarUpdate" hidden></button>
      <button type="button" id="standaloneTitlebarSettings" class="titlebarIconBtn" title="Settings" aria-label="Settings">
        <svg viewBox="-1 -1 18 18" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M13.2 9.8a1.2 1.2 0 0 0 .24 1.32l.04.04a1.45 1.45 0 1 1-2.05 2.05l-.04-.04a1.2 1.2 0 0 0-1.32-.24 1.2 1.2 0 0 0-.73 1.1v.12a1.45 1.45 0 1 1-2.9 0v-.06a1.2 1.2 0 0 0-.78-1.1 1.2 1.2 0 0 0-1.32.24l-.04.04a1.45 1.45 0 1 1-2.05-2.05l.04-.04a1.2 1.2 0 0 0 .24-1.32 1.2 1.2 0 0 0-1.1-.73h-.12a1.45 1.45 0 1 1 0-2.9h.06a1.2 1.2 0 0 0 1.1-.78 1.2 1.2 0 0 0-.24-1.32l-.04-.04a1.45 1.45 0 1 1 2.05-2.05l.04.04a1.2 1.2 0 0 0 1.32.24h.06a1.2 1.2 0 0 0 .73-1.1v-.12a1.45 1.45 0 1 1 2.9 0v.06a1.2 1.2 0 0 0 .73 1.1 1.2 1.2 0 0 0 1.32-.24l.04-.04a1.45 1.45 0 1 1 2.05 2.05l-.04.04a1.2 1.2 0 0 0-.24 1.32v.06a1.2 1.2 0 0 0 1.1.73h.12a1.45 1.45 0 1 1 0 2.9h-.06a1.2 1.2 0 0 0-1.1.73Z"/></svg>
      </button>
      <div id="standaloneWindowControls">
        <button type="button" id="standaloneWinMin" class="titlebarWinBtn" title="Minimize" aria-label="Minimize">
          <svg viewBox="0 0 12 12" width="11" height="11"><path d="M2 6h8" stroke="currentColor" stroke-width="1.2"/></svg>
        </button>
        <button type="button" id="standaloneWinMax" class="titlebarWinBtn" title="Maximize" aria-label="Maximize">
          <svg viewBox="0 0 12 12" width="11" height="11"><rect x="2" y="2" width="8" height="8" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
        </button>
        <button type="button" id="standaloneWinClose" class="titlebarWinBtn titlebarWinClose" title="Close" aria-label="Close">
          <svg viewBox="0 0 12 12" width="11" height="11"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>
        </button>
      </div>
    </div>
  </header>
  <div class="winResizeEdge" data-edge="n"></div>
  <div class="winResizeEdge" data-edge="s"></div>
  <div class="winResizeEdge" data-edge="e"></div>
  <div class="winResizeEdge" data-edge="w"></div>
  <div class="winResizeEdge" data-edge="nw"></div>
  <div class="winResizeEdge" data-edge="ne"></div>
  <div class="winResizeEdge" data-edge="sw"></div>
  <div class="winResizeEdge" data-edge="se"></div>`;
}

function aboutDialogHtml(): string {
  return `<dialog id="standaloneAboutDialog">
    <div class="standaloneAboutCard">
      <header class="standaloneAboutHeader">
        <div class="standaloneAboutIdentity">
          ${commitsIconLarge(48)}
          <div>
            <h2>Commits</h2>
            <p id="standaloneMenuVersion" class="standaloneAboutMeta"></p>
          </div>
        </div>
        <button type="button" id="standaloneAboutClose" class="standaloneSettingsClose" aria-label="Close">×</button>
      </header>
      <div class="standaloneAboutBody">
        <p class="standaloneAboutMeta">Dev: an-dr, 2026</p>
        <p><a href="https://github.com/an-dr/commits" id="standaloneMenuRepoLink" class="standaloneAboutLink">github.com/an-dr/commits</a></p>
      </div>
    </div>
  </dialog>`;
}

function wireTitlebar(): void {
  const sendWinAction = (action: string) => {
    window.ipc.postMessage(JSON.stringify({ __bonesWindowAction: action }));
  };
  document.getElementById("standaloneWinMin")?.addEventListener("click", () => sendWinAction("minimize"));
  document.getElementById("standaloneWinMax")?.addEventListener("click", () => sendWinAction("toggleMaximize"));
  document.getElementById("standaloneWinClose")?.addEventListener("click", () => sendWinAction("close"));
  const aboutDialog = document.getElementById("standaloneAboutDialog") as HTMLDialogElement | null;
  const closeAboutAnimated = () => {
    if (!aboutDialog || !aboutDialog.open || aboutDialog.classList.contains("closing")) return;
    aboutDialog.classList.add("closing");
    window.setTimeout(() => {
      aboutDialog.classList.remove("closing");
      aboutDialog.close();
    }, 130);
  };
  const changelogMarkdown = (globalThis as { __COMMITS_CHANGELOG__?: string }).__COMMITS_CHANGELOG__ ?? "";
  const changelogDialog = new ChangelogDialog(changelogMarkdown, (url) => {
    post({ command: "openExternalUrl", url });
  });
  document.getElementById("standaloneTitlebarVscodeMarketplace")?.addEventListener("click", () => {
    document.getElementById("standaloneHelpMenuList")!.hidden = true;
    post({ command: "openExternalUrl", url: "https://marketplace.visualstudio.com/items?itemName=an-dr.commits" });
  });
  document.getElementById("standaloneTitlebarChangelog")?.addEventListener("click", () => {
    document.getElementById("standaloneHelpMenuList")!.hidden = true;
    changelogDialog.open();
  });
  document.getElementById("standaloneTitlebarAbout")?.addEventListener("click", () => {
    document.getElementById("standaloneHelpMenuList")!.hidden = true;
    aboutDialog?.showModal();
  });
  document.getElementById("standaloneAboutClose")?.addEventListener("click", closeAboutAnimated);
  aboutDialog?.addEventListener("click", (e) => {
    if (e.target === aboutDialog) closeAboutAnimated();
  });
  aboutDialog?.addEventListener("cancel", (e) => {
    e.preventDefault();
    closeAboutAnimated();
  });

  const wireDropdownMenu = (btnId: string, listId: string, onBeforeOpen?: () => void) => {
    const btn = document.getElementById(btnId) as HTMLButtonElement | null;
    const list = document.getElementById(listId) as HTMLUListElement | null;
    if (!btn || !list) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = list.hidden;
      closeAppMenu();
      for (const other of Array.from(document.querySelectorAll<HTMLElement>("#standaloneTitlebar .standaloneMenuList"))) {
        other.hidden = true;
      }
      for (const otherBtn of Array.from(document.querySelectorAll<HTMLElement>("#standaloneTitlebar .titlebarMenuBtn"))) {
        otherBtn.setAttribute("aria-expanded", "false");
      }
      if (willOpen) {
        onBeforeOpen?.();
        list.hidden = false;
      }
      btn.setAttribute("aria-expanded", String(willOpen));
    });
    document.addEventListener("click", (e) => {
      if (!list.hidden && !btn.parentElement?.contains(e.target as Node)) {
        list.hidden = true;
        btn.setAttribute("aria-expanded", "false");
      }
    });
  };

  wireDropdownMenu("standaloneToolsMenuBtn", "standaloneToolsMenuList", () => {
    const list = document.getElementById("standaloneToolsMenuList")!;
    list.replaceChildren();
    const tools = globalThis.viewState?.tools ?? [];
    for (const tool of tools) {
      if (!tool.command || tool.openArgs.length === 0) continue;
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = `Open in ${tool.name}`;
      btn.addEventListener("click", () => {
        list.hidden = true;
        const repo = lastActiveRepository;
        if (repo) {
          post({
            command: "runTool",
            repo,
            program: tool.command,
            args: tool.openArgs.map((arg) => arg.replace("{repo}", repo)),
          });
        }
      });
      li.append(btn);
      list.append(li);
    }
    if (list.childElementCount > 0) {
      const sep = document.createElement("li");
      sep.className = "standaloneMenuSeparator";
      sep.setAttribute("role", "separator");
      list.append(sep);
    }
    const cfgLi = document.createElement("li");
    const cfgBtn = document.createElement("button");
    cfgBtn.type = "button";
    cfgBtn.textContent = "Configure Tools…";
    cfgBtn.addEventListener("click", () => {
      list.hidden = true;
      document.getElementById("standaloneTitlebarSettings")?.click();
    });
    cfgLi.append(cfgBtn);
    list.append(cfgLi);
  });

  wireDropdownMenu("standaloneHelpMenuBtn", "standaloneHelpMenuList");

  const anyTitlebarMenuOpen = (): boolean =>
    document.querySelector("#standaloneTitlebar .standaloneMenuList:not([hidden])") !== null;
  for (const btnId of ["standaloneMenuButton", "standaloneToolsMenuBtn", "standaloneHelpMenuBtn"]) {
    const btn = document.getElementById(btnId);
    btn?.addEventListener("mouseenter", () => {
      if (!anyTitlebarMenuOpen()) return;
      const ownList = btn.parentElement?.querySelector<HTMLElement>(".standaloneMenuList");
      if (ownList?.hidden) {
        btn.click();
      }
    });
  }

  const drag = document.getElementById("standaloneTitlebarDrag");
  drag?.addEventListener("mousedown", (e) => {
    if (e.button === 0) sendWinAction("drag");
  });
  drag?.addEventListener("dblclick", () => sendWinAction("toggleMaximize"));
  for (const edge of Array.from(document.querySelectorAll<HTMLElement>(".winResizeEdge"))) {
    edge.addEventListener("mousedown", (e) => {
      if (e.button === 0 && edge.dataset.edge) {
        e.preventDefault();
        sendWinAction(`resize:${edge.dataset.edge}`);
      }
    });
  }
}

function appMenuHtml(): string {
  return `<div id="standaloneMenuWrap">
    <div class="standaloneMenu">
      <button type="button" id="standaloneMenuButton" class="titlebarMenuBtn" aria-haspopup="true" aria-expanded="false" title="File">File</button>
      <ul class="standaloneMenuList" hidden>
        <li><button type="button" id="standaloneMenuOpenRepo">Open&hellip;</button></li>
        <li class="standaloneMenuSeparator" id="standaloneMenuRecentGroup" hidden></li>
        <li class="standaloneMenuSectionLabel" id="standaloneMenuRecentLabel" hidden>Recent</li>
        <li class="standaloneMenuRecentInlineWrap"><ul class="standaloneMenuRecentInline" id="standaloneMenuRecentList"></ul></li>
        <li class="standaloneMenuSeparator" role="separator"></li>
        <li><button type="button" id="standaloneSettingsButton" disabled>Settings</button></li>
      </ul>
    </div>
    <span id="standaloneMenuStatus" aria-live="polite"></span>
  </div>`;
}

/**
 * Drives the menu: the top-level button opens Open/Settings/About; About's
 * own items fly out on hover (or focus, for keyboard use) via CSS alone.
 * Everything closes on selection, a click elsewhere, or Escape.
 */
function wireAppMenu(): void {
  const wrap = document.getElementById("standaloneMenuWrap")!;
  const menuButton = document.getElementById("standaloneMenuButton") as HTMLButtonElement;
  const list = wrap.querySelector<HTMLUListElement>(".standaloneMenuList")!;

  // Hovering a group opens its flyout; leaving it closes on a delay rather
  // than immediately. The delay is not politeness -- the flyout opens to the
  // left and its first item sits below the parent row, so the pointer is
  // always outside the group for part of the trip, and an immediate close
  // makes the items unreachable by any straight path. Re-entering (which
  // includes entering the flyout itself, a descendant) cancels the pending
  // close.
  // Long enough for a hesitant hand: the measured traverse from the parent
  // row to the furthest item is a little over 200ms moved briskly, and only
  // part of that is spent outside the group, so this leaves room to slow down
  // or pause without the flyout vanishing mid-reach.
  const CLOSE_DELAY_MS = 400;
  const groups = Array.from(list.querySelectorAll<HTMLLIElement>(".standaloneMenuGroup"));
  let closeTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelClose = (): void => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };
  const closeGroups = (): void => {
    cancelClose();
    for (const group of groups) group.classList.remove("is-open");
  };
  const scheduleClose = (group: HTMLLIElement): void => {
    if (closeTimer !== undefined) return;
    closeTimer = setTimeout(() => {
      group.classList.remove("is-open");
      closeTimer = undefined;
    }, CLOSE_DELAY_MS);
  };

  /**
   * Whether the pointer is still plausibly on its way to `group`'s flyout:
   * inside the box that encloses both the parent row and the flyout, which
   * is the corridor the pointer has to cross between them. Tested from
   * coordinates rather than with a transparent bridge element, so nothing
   * here swallows a click meant for what is underneath.
   */
  const withinReach = (group: HTMLLIElement, x: number, y: number): boolean => {
    const sub = group.querySelector<HTMLUListElement>(".standaloneMenuSubList");
    if (sub === null) return false;
    const row = group.getBoundingClientRect();
    const flyout = sub.getBoundingClientRect();
    return (
      x >= Math.min(row.left, flyout.left) &&
      x <= Math.max(row.right, flyout.right) &&
      y >= Math.min(row.top, flyout.top) &&
      y <= Math.max(row.bottom, flyout.bottom)
    );
  };

  for (const group of groups) {
    group.addEventListener("pointerenter", () => {
      // Cancelling the pending close would otherwise strand a sibling's
      // flyout open, since one timer serves them all. Entering any group
      // shuts the others outright -- there is no journey to protect there.
      cancelClose();
      for (const other of groups) {
        if (other !== group) other.classList.remove("is-open");
      }
      group.classList.add("is-open");
    });
    // Covers leaving in one quick flick, where no further move arrives inside
    // the corridor to keep it alive.
    group.addEventListener("pointerleave", () => scheduleClose(group));
  }

  // The corridor rule proper: while a flyout is open, every move that is
  // still heading for it cancels the pending close, so hesitating on the way
  // costs nothing. Only leaving the corridor starts the clock.
  document.addEventListener("pointermove", (event) => {
    const open = groups.find((group) => group.classList.contains("is-open"));
    if (open === undefined) return;
    if (withinReach(open, event.clientX, event.clientY)) cancelClose();
    else scheduleClose(open);
  });

  const setMenuOpen = (open: boolean): void => {
    if (open) {
      for (const other of Array.from(document.querySelectorAll<HTMLElement>("#standaloneTitlebar .standaloneMenuList"))) {
        if (other !== list) other.hidden = true;
      }
      for (const otherBtn of Array.from(document.querySelectorAll<HTMLElement>("#standaloneTitlebar .titlebarMenuBtn"))) {
        if (otherBtn !== menuButton) otherBtn.setAttribute("aria-expanded", "false");
      }
    }
    list.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
    // A flyout left open would reappear with the menu next time it opens.
    if (!open) closeGroups();
  };
  closeAppMenu = () => setMenuOpen(false);

  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    setMenuOpen(list.hidden);
  });
  document.getElementById("standaloneMenuOpenRepo")!.addEventListener("click", () => {
    setMenuOpen(false);
    showRepositoryOverlay();
  });
  document.getElementById("standaloneMenuRepoLink")!.addEventListener("click", (event) => {
    event.preventDefault();
    setMenuOpen(false);
    post({ command: "openExternalUrl", url: "https://github.com/an-dr/commits" });
  });
  document.getElementById("standaloneMenuCloneCommitsRepo")!.addEventListener("click", () => {
    setMenuOpen(false);
    post({ command: "standaloneCloneCommitsRepo" });
  });
  document.getElementById("standaloneMenuOpenCommitsRepo")!.addEventListener("click", () => {
    setMenuOpen(false);
    post({ command: "standaloneOpenCommitsRepo" });
  });
  document.getElementById("standaloneMenuOpenCommitsRepoFolder")!.addEventListener("click", () => {
    setMenuOpen(false);
    post({ command: "standaloneOpenCommitsRepoFolder" });
  });
  document.getElementById("standaloneMenuUpdate")!.addEventListener("click", () => {
    setMenuOpen(false);
    post({ command: "standaloneStartUpdate" });
  });
  document.getElementById("standaloneMenuInstall")!.addEventListener("click", () => {
    setMenuOpen(false);
    post({ command: "standaloneInstall" });
  });
  document.getElementById("standaloneMenuRegister")!.addEventListener("click", (event) => {
    setMenuOpen(false);
    const registered = (event.currentTarget as HTMLElement).dataset.registered === "true";
    post({ command: registered ? "standaloneUnregister" : "standaloneRegister" });
  });
  document.addEventListener("click", () => setMenuOpen(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setMenuOpen(false);
  });
}

/**
 * Enables Open Commits Repo / Open Commits Repo Folder once the clone
 * exists, and shows transient feedback about the last clone/open/reveal
 * outcome. The message clears itself so a stale "Cloning…" never lingers.
 */
function updateCommitsRepoStatus(exists: boolean, message: string): void {
  const openButton = document.getElementById("standaloneMenuOpenCommitsRepo") as HTMLButtonElement | null;
  const folderButton = document.getElementById("standaloneMenuOpenCommitsRepoFolder") as HTMLButtonElement | null;
  if (openButton) openButton.disabled = !exists;
  if (folderButton) folderButton.disabled = !exists;
  showMenuStatus(message);
}

/**
 * Shows the Update entry once a check finds a newer version, and reports
 * transient feedback about a download in progress or its outcome. Once
 * `ready` (the download is staged), the label switches to prompting a
 * restart rather than offering to start the same download again.
 */
function updateUpdateStatus(available: boolean, version: string, ready: boolean, message: string): void {
  const button = document.getElementById("standaloneMenuUpdate") as HTMLButtonElement | null;
  if (button) {
    button.hidden = !available;
    button.textContent = ready ? "Restart to update" : `Update to ${version}`;
  }
  const titlebarUpdate = document.getElementById("standaloneTitlebarUpdate") as HTMLButtonElement | null;
  if (titlebarUpdate) {
    titlebarUpdate.hidden = !available;
    titlebarUpdate.textContent = ready ? "Restart to update" : `Update ${version} available`;
  }
  showMenuStatus(message);
}

/**
 * Shows the Install entry once boot determines this run is not the one
 * installed at the canonical location, and reports transient feedback about
 * an install attempt. `staged` (an existing launcher will apply this on its
 * next start) switches the label to prompting a restart, the same as the
 * Update entry once its download is staged. `done` (placed directly at the
 * install location -- nothing was installed there before, so nothing is
 * pending) hides the entry again: there is nothing further this run can do.
 *
 * The Register entry shows only in the installed run, offering whichever of
 * register and unregister the current registration calls for.
 */
function updateInstallStatus(
  status: "hidden" | "ready" | "staged" | "done",
  registration: "none" | "registered" | "unregistered",
  version: string,
  message: string,
): void {
  const button = document.getElementById("standaloneMenuInstall") as HTMLButtonElement | null;
  if (button) {
    button.hidden = status === "hidden" || status === "done";
    button.textContent = status === "staged" ? "Restart to install" : "Install and register";
  }
  const registerButton = document.getElementById("standaloneMenuRegister") as HTMLButtonElement | null;
  if (registerButton) {
    registerButton.hidden = registration === "none";
    registerButton.dataset.registered = String(registration === "registered");
    registerButton.textContent = registration === "registered" ? "Unregister from system" : "Register with system";
  }
  const versionLabel = document.getElementById("standaloneMenuVersion");
  if (versionLabel && version) versionLabel.textContent = `Version ${version}`;
  showMenuStatus(message);
}

/** Transient feedback shared by the Commits Repo and Update menu actions. */
let menuStatusTimer: number | null = null;
function showMenuStatus(message: string): void {
  const status = document.getElementById("standaloneMenuStatus");
  if (!status) return;
  status.textContent = message;
  if (menuStatusTimer !== null) window.clearTimeout(menuStatusTimer);
  menuStatusTimer = message
    ? window.setTimeout(() => { status.textContent = ""; }, 6_000)
    : null;
}

function repositoryOverlayHtml(): string {
  return `<div id="standaloneRepoOverlay" role="dialog" aria-modal="true" hidden>
    <form id="standaloneRepoForm">
      <h1>Open a Git repository</h1>
      <div id="standaloneRepoControls">
        <input id="standaloneRepoPath" placeholder="C:/path/to/repository" autocomplete="off">
        <button id="standaloneChooseRepo" type="button">Choose…</button>
        <button type="submit">Open</button>
      </div>
      <p id="standaloneRepoError" hidden></p>
      <h2 id="standaloneRecentTitle">Recent</h2>
      <ul id="standaloneRecentRepos" hidden></ul>
    </form>
  </div>`;
}

function wireRepositoryOverlay(): void {
  const form = document.getElementById("standaloneRepoForm") as HTMLFormElement;
  const input = document.getElementById("standaloneRepoPath") as HTMLInputElement;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // Empty means "the one I was in": the placeholder already says which,
    // so Enter reopens it without anyone having to type or click it. Nothing
    // opens on its own -- this is still a keystroke the user made.
    const path = input.value.trim() || lastActiveRepository;
    if (path) post({ command: "standaloneOpenRepository", path });
  });
  document.getElementById("standaloneChooseRepo")!.addEventListener("click", () => {
    post({ command: "standaloneChooseRepository" });
  });
}

function credentialPromptHtml(): string {
  return `<div id="standaloneCredentialOverlay" role="dialog" aria-modal="true" hidden>
    <form id="standaloneCredentialForm">
      <h1>Git needs credentials</h1>
      <p id="standaloneCredentialMessage"></p>
      <div id="standaloneCredentialControls">
        <input id="standaloneCredentialValue" autocomplete="off">
        <input id="standaloneCredentialPassword" type="password" placeholder="Password" autocomplete="off" hidden>
        <button type="submit">Send</button>
        <button id="standaloneCredentialCancel" type="button">Cancel</button>
      </div>
      <div id="standaloneCredentialGithubRow" hidden>
        <button id="standaloneCredentialGithubButton" type="button">Sign in to GitHub</button>
      </div>
      <p id="standaloneCredentialGithubStatus" hidden></p>
    </form>
  </div>`;
}

const credentialPrompts = new CredentialPrompts(
  showCredentialPrompt,
  hideCredentialPrompt,
  (id, value) => post({ command: "credentialResponse", id, value }),
);

/**
 * Answers the credential prompt a running Git command is waiting on.
 *
 * Without this the command simply hung: `commits-askpass` writes its question
 * and waits for an answer that nothing on this side ever asked for, so a push
 * over HTTPS did nothing at all and then failed with no explanation of what
 * it had been waiting for.
 */
function wireCredentialPrompt(): void {
  const form = document.getElementById("standaloneCredentialForm") as HTMLFormElement;
  const input = document.getElementById("standaloneCredentialValue") as HTMLInputElement;
  const password = document.getElementById("standaloneCredentialPassword") as HTMLInputElement;
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    // A username prompt collects its password in the same form, so the
    // password prompt Git asks moments later never needs its own dialog.
    credentialPrompts.answer(input.value, password.hidden ? undefined : password.value);
  });
  // Cancelling answers with nothing rather than staying silent: Git then
  // fails on the spot with its own authentication error, where silence
  // leaves the command hanging until askpass times out.
  document.getElementById("standaloneCredentialCancel")!.addEventListener("click", () => {
    credentialPrompts.answer("");
  });
  document.getElementById("standaloneCredentialGithubButton")!.addEventListener("click", () => {
    const id = credentialPrompts.currentId();
    if (id === null) return;
    post({ command: "githubSignIn", id });
    document.getElementById("standaloneCredentialControls")!.hidden = true;
    document.getElementById("standaloneCredentialGithubRow")!.hidden = true;
    setGithubStatus("Starting sign-in…");
  });
}

/**
 * Renders each argument as its own line via text nodes, not `innerHTML`:
 * `userCode`/`verificationUri` come from GitHub's own response, not this
 * app's own literal text, so they are not safe to interpolate as markup.
 */
function setGithubStatus(...lines: string[]): void {
  const status = document.getElementById("standaloneCredentialGithubStatus")!;
  status.replaceChildren(
    ...lines.flatMap((line, index) =>
      index === 0 ? [document.createTextNode(line)] : [document.createElement("br"), document.createTextNode(line)],
    ),
  );
  status.hidden = false;
}

/**
 * `message` is Git's own question ("Username for 'https://github.com': "),
 * inserted as text: it carries a remote URL, which is not this app's to
 * render as markup.
 */
function showCredentialPrompt(id: string, message: string): void {
  const overlay = document.getElementById("standaloneCredentialOverlay")!;
  const input = document.getElementById("standaloneCredentialValue") as HTMLInputElement;
  const password = document.getElementById("standaloneCredentialPassword") as HTMLInputElement;
  document.getElementById("standaloneCredentialMessage")!.textContent = message.trim();
  const usernameHost = credentialPromptHost(message, "Username");
  // Git says which of the two it is asking for, and a password must not be
  // left readable on screen.
  input.type = usernameHost === null && /password|passphrase/i.test(message) ? "password" : "text";
  input.value = "";
  password.hidden = usernameHost === null;
  password.value = "";
  document.getElementById("standaloneCredentialControls")!.hidden = false;
  document.getElementById("standaloneCredentialGithubRow")!.hidden = usernameHost !== "github.com";
  const status = document.getElementById("standaloneCredentialGithubStatus")!;
  status.hidden = true;
  status.replaceChildren();
  overlay.hidden = false;
  input.focus();
}

function hideCredentialPrompt(): void {
  (document.getElementById("standaloneCredentialValue") as HTMLInputElement).value = "";
  (document.getElementById("standaloneCredentialPassword") as HTMLInputElement).value = "";
  document.getElementById("standaloneCredentialOverlay")!.hidden = true;
}

/** A running GitHub sign-in's progress, for the prompt it is answering. */
function handleGithubSignIn(
  promptId: string,
  signInStatus: string,
  userCode: string,
  verificationUri: string,
  message: string,
): void {
  if (promptId !== credentialPrompts.currentId()) return;
  if (signInStatus === "done") {
    credentialPrompts.resolve(promptId);
    return;
  }
  if (signInStatus === "code") {
    setGithubStatus(
      `Enter code ${userCode} at ${verificationUri}`,
      "Leave this window open after approving it there — it can take a few seconds to notice.",
    );
    post({ command: "openExternalUrl", url: verificationUri });
  } else {
    setGithubStatus(message || "GitHub sign-in failed.");
  }
}

/**
 * Lists previously opened repositories as one-click entries.
 *
 * Paths are inserted as text rather than markup, since a repository path is
 * arbitrary user input that reaches this list from persisted state.
 */
function renderRecentRepositories(recent: readonly string[]): void {
  const list = document.getElementById("standaloneRecentRepos")!;
  list.replaceChildren();
  list.hidden = recent.length === 0;
  document.getElementById("standaloneRecentTitle")!.hidden = recent.length === 0;
  for (const path of recent) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "standaloneRecentRepo";
    button.textContent = path;
    button.title = path;
    button.addEventListener("click", () => post({ command: "standaloneOpenRepository", path }));
    item.append(button);
    list.append(item);
  }
}

/**
 * The chooser's contents, kept here because the screen is opened from two
 * places -- startup, which brings them along, and the menu, which does not.
 * Rendering only on arrival left the menu's chooser permanently empty.
 */
let recentRepositories: readonly string[] = [];
let lastActiveRepository = "";
/** Closes the app menu from outside it; wired once by `wireAppMenu`. */
let closeAppMenu = (): void => undefined;

function rememberRecentRepositories(recent: readonly string[], lastActive: string): void {
  recentRepositories = recent;
  lastActiveRepository = lastActive;
  renderRecentRepositories(recent);
  renderRecentMenu(recent);
}

/**
 * Fills the menu's Recent flyout, and hides the whole group when there is
 * nothing to list -- an empty flyout that opens onto nothing is worse than no
 * entry at all.
 *
 * Paths are set as text, never markup: they reach here from persisted state,
 * which is to say from whatever the user once opened.
 */
function renderRecentMenu(recent: readonly string[]): void {
  const group = document.getElementById("standaloneMenuRecentGroup")!;
  const label = document.getElementById("standaloneMenuRecentLabel");
  const list = document.getElementById("standaloneMenuRecentList")!;
  group.hidden = recent.length === 0;
  if (label) label.hidden = recent.length === 0;
  list.replaceChildren();
  for (const path of recent) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = shortRepositoryName(path);
    button.title = path;
    button.addEventListener("click", () => {
      closeAppMenu();
      post({ command: "standaloneOpenRepository", path });
    });
    item.append(button);
    list.append(item);
  }
}

/**
 * The folder name, which is what distinguishes one entry from another at a
 * glance; the full path stays on the tooltip. A menu is too narrow for
 * `C:/long/path/to/repo`, and truncating from the left hides exactly the part
 * that identifies it.
 */
function shortRepositoryName(path: string): string {
  const parts = path.split(/[\\/]/).filter((part) => part.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : path;
}

function showRepositoryOverlay(reason = ""): void {
  const error = document.getElementById("standaloneRepoError")!;
  error.textContent = reason;
  error.hidden = reason.length === 0;
  // Re-rendered on every open: the list changes as repositories are opened,
  // and this screen is the only place it is shown.
  renderRecentRepositories(recentRepositories);
  const input = document.getElementById("standaloneRepoPath") as HTMLInputElement;
  // Named, not filled in: an empty box with a placeholder invites typing,
  // while a pre-filled path has to be cleared before anything else can be
  // typed. Enter on the empty box takes it (see wireRepositoryOverlay).
  input.placeholder = lastActiveRepository || "C:/path/to/repository";
  document.getElementById("standaloneRepoOverlay")!.hidden = false;
  // Lifts the app menu over the overlay: it is the only toolbar control that
  // still means anything with no repository open (Open..., Recent, settings).
  document.body.classList.add("repoOverlayOpen");
  input.focus();
}

function hideRepositoryOverlay(): void {
  document.getElementById("standaloneRepoOverlay")!.hidden = true;
  document.body.classList.remove("repoOverlayOpen");
}

function post(message: RequestMessage | StandaloneMessage): void {
  window.ipc.postMessage(JSON.stringify(message));
}

function readState(): WebViewState | null {
  try {
    const value = localStorage.getItem(STATE_KEY) ?? localStorage.getItem(LEGACY_STATE_KEY);
    return value === null ? null : (JSON.parse(value) as WebViewState);
  } catch {
    return null;
  }
}

function writeState(state: WebViewState): void {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify(state));
  } catch {
    // The embedded page may be hosted at an origin without persistent storage.
  }
}

void boot();
