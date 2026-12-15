import { PanelBar } from "./panelBar";
import { nextPanelMode, type PanelMode, readPanelMode, savePanelMode } from "./panelMode";
import { createTabBar, type TabBarHandle } from "./tabBar";
import { toolbarIcons } from "./utils/icons";
import { clamp } from "./utils/math";

/** Narrowest and widest the panel may be dragged, in pixels. */
const MIN_WIDTH = 140;
const MAX_WIDTH = 600;

/** Width used until the user drags the panel. */
export const DEFAULT_FILES_PANEL_WIDTH = 280;

/** Minimum panel height (px) to show Files and Commit/Details cards stacked; below this, switches to tabs. */
const MIN_STACKED_HEIGHT = 480;

/**
 * Persistent side panel listing the files changed by the selected commit.
 *
 * The panel renders HTML it is given rather than a file tree, so the caller
 * owns how a change list is presented and this class stays layout-only.
 */
export class FilesPanel {
  private readonly panel: HTMLElement;
  private readonly bar: PanelBar;
  private readonly toggleBtn: HTMLElement;
  private readonly modeBtn: HTMLButtonElement;
  private readonly tabBar: TabBarHandle;
  private readonly tabsElem: HTMLElement;
  private readonly contentElem: HTMLElement;
  private readonly footerElem: HTMLElement;
  private activeTab: "files" | "details" = "files";
  private preferTabbed: boolean = false;
  private mode: PanelMode;
  private panelWidth: number;
  private scrollTop: number = 0;
  private onWidthChange: (width: number) => void;

  constructor(
    width: number,
    hidden: boolean,
    onWidthChange: (width: number) => void = () => {},
    private readonly onVisibilityChange: (hidden: boolean) => void = () => {}
  ) {
    this.panelWidth = clampWidth(width);
    this.mode = readPanelMode(FILES_PANEL_MODE_KEY, hidden);
    this.onWidthChange = onWidthChange;
    this.panel = document.getElementById("filesPanel")!;

    const resizeHandle = document.createElement("div");
    resizeHandle.id = "filesPanelResizeHandle";
    this.panel.appendChild(resizeHandle);
    this.setupResize(resizeHandle);

    this.bar = new PanelBar(this.panel);
    this.modeBtn = document.createElement("button");
    this.modeBtn.type = "button";
    this.modeBtn.className = "panelBarBtn filesPanelModeBtn";
    this.modeBtn.title = "Switch between stacked and tabbed cards";
    this.modeBtn.innerHTML =
      '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M2 6h12"/></svg>';
    this.modeBtn.addEventListener("click", () => {
      this.preferTabbed = !this.preferTabbed;
      this.syncContentEdges();
    });
    this.bar.addCloseButton(() => this.setMode("hidden"));
    const closeBtn = this.panel.querySelector(".panelBarClose, .panelBar button");
    if (closeBtn?.parentElement) {
      closeBtn.parentElement.insertBefore(this.modeBtn, closeBtn);
    }

    this.tabBar = createTabBar(
      {
        id: "filesPanelTabs",
        items: [
          { id: "files", icon: toolbarIcons.changedFiles, label: "Files", active: true },
          { id: "details", icon: toolbarIcons.details, label: "Details" }
        ]
      },
      (id) => this.selectTab(id === "details" ? "details" : "files")
    );
    this.tabsElem = this.tabBar.element;
    this.tabsElem.hidden = true;
    this.panel.appendChild(this.tabsElem);

    // The panel owns its toolbar toggle the way the branch panel owns its own,
    // so its visibility has exactly one source of truth.
    this.toggleBtn = document.getElementById("filesPanelToggleBtn")!;
    this.toggleBtn.addEventListener("click", () => this.cycleMode());

    this.contentElem = document.createElement("div");
    this.contentElem.id = "filesPanelContent";
    this.panel.appendChild(this.contentElem);

    this.footerElem = document.createElement("div");
    this.footerElem.id = "filesPanelFooter";
    this.panel.appendChild(this.footerElem);

    const layoutObserver = new ResizeObserver(() => this.syncContentEdges());
    layoutObserver.observe(this.footerElem);
    layoutObserver.observe(this.panel);

    this.contentElem.addEventListener("scroll", () => {
      this.scrollTop = this.contentElem.scrollTop;
    });

    // Opens as the user last left it: the panel is theirs to show or hide now,
    // rather than something a selection opens and a cleared selection closes.
    this.applyInlineWidth(this.panelWidth);
    this.applyLayout();
    this.showPlaceholder();
  }

  /** Drags the left edge, committing the new width only when the drag ends. */
  private setupResize(handle: HTMLElement) {
    let startX = 0;
    let startWidth = 0;
    const onMove = (e: MouseEvent) => {
      // The panel is on the right, so dragging left widens it.
      const width = clampWidth(startWidth - (e.clientX - startX));
      this.panelWidth = width;
      this.applyWidth(width);
      this.applyInlineWidth(width);
      this.fitFileCounts();
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      this.onWidthChange(this.panelWidth);
    };
    handle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      startX = e.clientX;
      startWidth = this.panelWidth;
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  }

  /** Width the rest of the layout reserves; zero while the panel is hidden. */
  private applyWidth(width: number) {
    document.body.style.setProperty("--files-panel-width", width + "px");
  }

  /** The panel's own width, kept while hidden so it reopens as the user left it. */
  private applyInlineWidth(width: number) {
    document.body.style.setProperty("--files-panel-inline-width", width + "px");
  }

  /** Opens the panel when it is hidden; leaves it as it is otherwise. */
  public show() {
    if (this.mode === "hidden") {
      this.setMode("pinned");
    }
  }

  /** Closes the panel when it is open; leaves it as it is otherwise. */
  public hide() {
    this.setMode("hidden");
  }

  public isHidden(): boolean {
    return this.mode === "hidden";
  }

  public toggle() {
    this.cycleMode();
  }

  private cycleMode() {
    this.setMode(nextPanelMode(this.mode));
  }

  private setMode(mode: PanelMode) {
    if (this.mode === mode) {
      return;
    }
    this.mode = mode;
    savePanelMode(FILES_PANEL_MODE_KEY, mode);
    this.applyLayout();
    this.onVisibilityChange(this.mode !== "pinned");
  }

  /** Paints the current visibility onto the body and the toolbar toggle. */
  private applyLayout() {
    document.body.classList.toggle("filesPanelHidden", this.mode === "hidden");
    document.body.classList.toggle("filesPanelAuto", this.mode === "auto");
    const reservedWidth = this.mode === "pinned" ? this.panelWidth : this.mode === "auto" ? 10 : 0;
    this.applyWidth(reservedWidth);
    this.toggleBtn.classList.toggle("active", this.mode !== "hidden");
    this.toggleBtn.innerHTML =
      this.mode === "pinned"
        ? toolbarIcons.filesPanel
        : this.mode === "auto"
          ? toolbarIcons.filesPanelAuto
          : toolbarIcons.sidebarHidden;
    this.toggleBtn.title =
      this.mode === "pinned"
        ? "Panel pinned. Click to auto-hide it"
        : this.mode === "auto"
          ? "Panel auto-hides; point at the right edge to show it. Click to hide it"
          : "Panel hidden. Click to pin it";
    if (this.mode !== "hidden") {
      requestAnimationFrame(() => this.fitFileCounts());
    }
  }

  /** Replaces the file list, restoring the scroll position the user left. */
  public setContent(html: string) {
    this.contentElem.innerHTML = html;
    this.contentElem.scrollTop = this.scrollTop;
    requestAnimationFrame(() => this.fitFileCounts());
  }

  /** Hides per-file +N -M counts on rows whose filename would otherwise clip. */
  private fitFileCounts() {
    for (const counts of Array.from(
      this.contentElem.querySelectorAll<HTMLElement>(".changesFileCounts, .gitFileAddDel")
    )) {
      counts.style.display = "";
      const row = counts.closest<HTMLElement>(".changesFileRow, li");
      const name = row?.querySelector<HTMLElement>(".changesFileName, .gitFileName");
      if (name && name.scrollWidth > name.clientWidth + 1) {
        counts.style.display = "none";
      }
    }
  }

  public setFooter(html: string) {
    this.footerElem.innerHTML = html;
    this.syncContentEdges();
  }

  public setContentLoading() {
    this.contentElem.innerHTML = `<div class="filesPanelPlaceholder">${l10n.loading}</div>`;
  }

  private showPlaceholder() {
    this.contentElem.innerHTML = `<div class="filesPanelPlaceholder">${l10n.filesPanelPlaceholder}</div>`;
  }

  /** Returns the panel to its no-commit-selected state. */
  public clear() {
    this.scrollTop = 0;
    this.footerElem.innerHTML = "";
    this.syncContentEdges();
    this.showPlaceholder();
  }

  public getContentElem(): HTMLElement {
    return this.contentElem;
  }

  private selectTab(tab: "files" | "details") {
    this.activeTab = tab;
    this.panel.dataset.activeTab = tab;
    this.tabBar.setActive(tab);
    if (tab === "files") {
      requestAnimationFrame(() => this.fitFileCounts());
    }
  }

  /**
   * Insets the scrolling area by the footer height when stacked, or switches
   * to a two-tab layout (Files / Commit or Details) when the panel is shorter
   * than `MIN_STACKED_HEIGHT`.
   */
  private syncContentEdges() {
    const hasFooter = this.footerElem.childElementCount > 0;
    const panelHeight = this.panel.clientHeight;
    const threshold =
      typeof viewState !== "undefined" && typeof viewState.commitPanelAutoTabHeight === "number"
        ? viewState.commitPanelAutoTabHeight
        : MIN_STACKED_HEIGHT;
    const forcedCompact = hasFooter && panelHeight > 0 && panelHeight < threshold;
    const compact = hasFooter && (forcedCompact || this.preferTabbed);
    this.modeBtn.hidden = !hasFooter || forcedCompact;
    this.modeBtn.classList.toggle("active", this.preferTabbed);
    this.modeBtn.title = this.preferTabbed ? "Show cards stacked" : "Show cards in tabs";
    this.panel.classList.toggle("compactTabs", compact);
    this.tabsElem.hidden = !compact;
    const isCommitComposer = this.footerElem.querySelector(".changesFooter") !== null;
    this.tabBar.setItem("details", {
      label: isCommitComposer ? "Commit" : "Details",
      icon: isCommitComposer ? toolbarIcons.commit : toolbarIcons.details
    });
    if (compact) {
      this.panel.dataset.activeTab = this.activeTab;
      this.contentElem.style.bottom = "0px";
      if (this.activeTab === "files") {
        requestAnimationFrame(() => this.fitFileCounts());
      }
      return;
    }
    const footer = this.footerElem.offsetHeight;
    this.contentElem.style.bottom = footer > 0 ? footer + "px" : "";
  }
}

function clampWidth(width: number): number {
  return clamp(width, MIN_WIDTH, MAX_WIDTH);
}

const FILES_PANEL_MODE_KEY = "commits.filesPanelMode";
