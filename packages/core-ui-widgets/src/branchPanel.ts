import { renderBranchPanel } from "./branchPanelRender";
import { nextPanelMode, type PanelMode, readPanelMode, savePanelMode } from "./panelMode";
import { PanelBar } from "./panelBar";
import { animateClose, animateOpen } from "./utils/motion";
import { toolbarIcons } from "./utils/icons";
import { clamp } from "./utils/math";
import { widgetSettings } from "./widgetSettings";
import { l10n } from "./strings";

export const DEFAULT_BRANCH_PANEL_WIDTH = 220;

/** Narrowest and widest the panel may be dragged, in pixels. */
const MIN_WIDTH = 140;
const MAX_WIDTH = 600;

/**
 * Marks an option as a tag rather than a branch, so the panel can section them
 * apart without a second list. Stripped before the name reaches the user.
 */
export const TAG_PREFIX = "tags/";

export interface BranchPanelState {
  hidden: boolean;
  width: number;
  /** Sections and folders the user has collapsed, by key. */
  collapsed?: readonly string[];
}

export interface BranchPanelRenderOption {
  name: string;
  value: string;
  selected: boolean;
  current: boolean;
}

/** What HEAD points at, named the way a Git client's branch panel names it. */
export interface BranchPanelHead {
  /** Checked-out branch, or null while HEAD is detached. */
  branch: string | null;
  /** Commit HEAD resolves to, shown abbreviated beside the row. */
  hash: string | null;
}

/** What the host knows about where refs come from and where they go. */
export interface BranchPanelRemoteInfo {
  /** Upstream of each local branch that tracks one, by branch name. */
  upstreams: Readonly<Record<string, string>>;
  /** Fetch URL of each remote, by remote name. */
  remotes: Readonly<Record<string, string>>;
  /** `remote.pushDefault` (local config): the remote a plain push resolves to. */
  defaultRemote: string | null;
  /** Remote name for each tag known to exist on a remote, by tag name. */
  remoteTags?: Readonly<Record<string, string>>;
}

export const NO_REMOTE_INFO: BranchPanelRemoteInfo = { upstreams: {}, remotes: {}, defaultRemote: null };

/** A right-click on a remote's section header; never a real ref name (`:` cannot appear in one). */
export const REMOTE_HEADER_PREFIX = "remote:";

/** A right-click on the local branches section header. */
export const LOCAL_HEADER_KEY = "local";

export interface BranchPanelRenderModel {
  options: readonly BranchPanelRenderOption[];
  head: BranchPanelHead;
  remoteInfo: BranchPanelRemoteInfo;
  filter: string;
  collapsedFolders: ReadonlySet<string>;
  /** Sorts folders above plain refs; matches `branchPanel.groupsFirst`. */
  groupsFirst: boolean;
  /** Collapses a chain of single-child folders into one row. */
  flattenSingleChildGroups: boolean;
  /** When true, the Default Branch shortcut targets the default remote's branch. */
  defaultBranchUseRemote?: boolean;
}

/** Owns the branch sidebar layout; behavior is added separately. */
export class BranchPanel {
  private readonly list: HTMLElement;
  private readonly sidebar: HTMLElement;
  private readonly toggle: HTMLElement;
  private readonly bar: PanelBar;
  private readonly onLayoutChange: (state: BranchPanelState) => void;
  private readonly onSelect: (value: string, additive: boolean) => void;
  private defaultBranchUseRemote = false;
  private readonly onAction: (
    value: string,
    kind: "doubleClick" | "contextMenu",
    source: HTMLElement,
    event: MouseEvent
  ) => void;
  private width: number;
  private mode: PanelMode;
  private filter = "";
  private readonly collapsedFolders: Set<string>;
  private options: BranchPanelRenderOption[] = [];
  private head: BranchPanelHead = { branch: null, hash: null };
  private remoteInfo: BranchPanelRemoteInfo = NO_REMOTE_INFO;

  constructor(
    state: Partial<BranchPanelState> | undefined,
    onLayoutChange: (state: BranchPanelState) => void,
    onSelect: (value: string, additive: boolean) => void,
    onAction: (
      value: string,
      kind: "doubleClick" | "contextMenu",
      source: HTMLElement,
      event: MouseEvent
    ) => void,
    onAddRemote: () => void
  ) {
    this.sidebar = document.getElementById("branchPanelSidebar")!;
    this.list = document.getElementById("branchPanel")!;
    this.toggle = document.getElementById("sidebarToggleBtn")!;
    this.onLayoutChange = onLayoutChange;
    this.onSelect = onSelect;
    this.onAction = onAction;
    this.width = state?.width ?? DEFAULT_BRANCH_PANEL_WIDTH;
    this.mode = readPanelMode(BRANCH_PANEL_MODE_KEY, state?.hidden ?? false);
    this.collapsedFolders = new Set(state?.collapsed ?? []);

    this.toggle.addEventListener("click", () => this.cycleMode());
    // Same state the toolbar toggle drives, so closing here leaves the toggle
    // able to bring the panel back and the persisted layout correct.
    this.bar = new PanelBar(this.sidebar);
    this.bar.addButton(toolbarIcons.plus, l10n.addRemote, onAddRemote);
    this.bar.addCloseButton(() => this.setMode("hidden"));
    this.setupResize(document.getElementById("branchPanelResizeHandle")!);
    this.setupBehavior();
    // Dragging the panel wider or narrower changes which labels fit.
    new ResizeObserver(() => this.fitTracking()).observe(this.list);
    this.applyLayout(false);
  }

  public setOptions(
    options: readonly { name: string; value: string }[],
    selected: string | readonly string[]
  ) {
    const chosen = typeof selected === "string" ? [selected] : selected;
    this.options = options.map((option) => ({
      ...option,
      selected: chosen.indexOf(option.value) > -1,
      current: false
    }));
    this.render();
  }

  /** Records tracking and remote data; a host that sends none keeps the plain panel. */
  public setRemoteInfo(info: BranchPanelRemoteInfo) {
    this.remoteInfo = info;
    this.render();
  }

  /** Names the checked-out branch and the revision it resolves to. */
  public setHead(branch: string | null, hash: string | null) {
    this.head = { branch, hash };
    for (const option of this.options) {
      option.current = option.value === branch;
    }
    this.render();
  }

  /** Marks exactly the given values as selected. */
  public setSelectedValues(values: readonly string[]) {
    for (const option of this.options) {
      option.selected = values.indexOf(option.value) > -1;
    }
    this.render();
  }

  public setSelected(value: string) {
    for (const option of this.options) {
      option.selected = option.value === value;
    }
    this.render();
  }

  public getState(): BranchPanelState {
    return { hidden: this.mode !== "pinned", width: this.width, collapsed: [...this.collapsedFolders] };
  }

  private cycleMode() {
    this.setMode(nextPanelMode(this.mode));
  }

  private setMode(mode: PanelMode) {
    this.mode = mode;
    savePanelMode(BRANCH_PANEL_MODE_KEY, mode);
    this.applyLayout();
  }

  private applyLayout(notify = true) {
    document.body.classList.toggle("branchPanelHidden", this.mode === "hidden");
    document.body.classList.toggle("branchPanelAuto", this.mode === "auto");
    const reservedWidth = this.mode === "pinned" ? this.width : this.mode === "auto" ? 10 : 0;
    document.body.style.setProperty("--branch-panel-width", `${reservedWidth}px`);
    this.sidebar.style.width = `${this.width}px`;
    this.toggle.classList.toggle("active", this.mode !== "hidden");
    this.toggle.innerHTML =
      this.mode === "pinned"
        ? toolbarIcons.sidebar
        : this.mode === "auto"
          ? toolbarIcons.sidebarAuto
          : toolbarIcons.sidebarHidden;
    this.toggle.title =
      this.mode === "pinned"
        ? l10n.reviewSidebarPinned
        : this.mode === "auto"
          ? l10n.reviewSidebarAuto
          : l10n.reviewSidebarHidden;
    if (notify) {
      this.onLayoutChange(this.getState());
    }
  }

  private setupResize(handle: HTMLElement) {
    handle.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = this.width;
      const move = (moveEvent: MouseEvent) => {
        this.width = clamp(startWidth + moveEvent.clientX - startX, MIN_WIDTH, MAX_WIDTH);
        this.applyLayout(false);
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        this.onLayoutChange(this.getState());
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    });
  }

  private setupBehavior() {
    const filter = document.createElement("input");
    filter.className = "branchPanelFilterInput";
    filter.type = "search";
    filter.placeholder = l10n.filterPlaceholder.replace("{0}", l10n.branch);
    filter.addEventListener("input", () => {
      this.filter = filter.value;
      this.render();
    });
    filter.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        filter.value = "";
        this.filter = "";
        this.render();
      }
    });
    this.sidebar.insertBefore(filter, this.list);

    this.list.addEventListener("click", (event) => {
      const remoteToggle = (event.target as Element).closest<HTMLElement>(
        ".branchPanelDefaultRemoteToggle"
      );
      if (remoteToggle !== null) {
        event.stopPropagation();
        this.defaultBranchUseRemote = !this.defaultBranchUseRemote;
        this.render();
        return;
      }
      const folder = (event.target as Element).closest<HTMLElement>(".branchPanelFolder");
      if (folder?.dataset.folder !== undefined) {
        if (this.collapsedFolders.has(folder.dataset.folder)) {
          this.collapsedFolders.delete(folder.dataset.folder);
          this.onLayoutChange(this.getState());
          this.render();
          // Re-found after the render: the rows it revealed grow into place.
          const opened = this.list.querySelector<HTMLElement>(
            `.branchPanelFolder[data-folder="${CSS.escape(folder.dataset.folder)}"]`
          );
          if (opened !== null) {
            animateOpen(foldedRows(opened));
          }
        } else {
          const key = folder.dataset.folder;
          this.collapsedFolders.add(key);
          this.onLayoutChange(this.getState());
          // The rows shrink away before the render drops them.
          void animateClose(foldedRows(folder)).then(() => this.render());
        }
        return;
      }
      const item = (event.target as Element).closest<HTMLElement>(".branchPanelItem");
      if (item?.dataset.value === undefined) {
        return;
      }
      // Ctrl (or Cmd) adds to or removes from the selection; a plain click
      // replaces it. The checkbox is what it looks like, so hitting the box
      // adds or removes without the modifier.
      const onCheck = (event.target as Element).closest(".branchPanelCheck") !== null;
      const additive = onCheck || event.ctrlKey || event.metaKey;
      this.onSelect(item.dataset.value, additive);
    });
    this.list.addEventListener("dblclick", (event) => this.dispatchAction(event, "doubleClick"));
    this.list.addEventListener("contextmenu", (event) => this.dispatchAction(event, "contextMenu"));
  }

  private dispatchAction(event: MouseEvent, kind: "doubleClick" | "contextMenu") {
    const item = (event.target as Element).closest<HTMLElement>(".branchPanelItem");
    if (item?.dataset.value !== undefined && item.dataset.value !== "") {
      event.stopPropagation();
      this.onAction(item.dataset.value, kind, item, event);
      return;
    }
    // A section header row (local branches or a remote): it has no ref value
    // of its own, so the header's folder key stands in for one.
    if (kind === "contextMenu") {
      const header = (event.target as Element).closest<HTMLElement>(".branchPanelSectionHeader");
      const folderKey = header?.dataset.folder;
      if (folderKey === LOCAL_HEADER_KEY || folderKey?.startsWith(REMOTE_HEADER_PREFIX) === true) {
        event.stopPropagation();
        this.onAction(folderKey, kind, header!, event);
      }
    }
  }

  /** True when the local branches section contains any prefix folder rows. */
  public hasLocalFolders(): boolean {
    const folders = this.list.querySelectorAll<HTMLElement>(
      `.branchPanelFolder:not(.branchPanelSectionHeader)[data-folder^="local/"]`
    );
    return folders.length > 0;
  }

  /** Expands every prefix folder under the Local branches section. */
  public expandLocalFolders() {
    for (const key of [...this.collapsedFolders]) {
      if (key.startsWith("local/")) {
        this.collapsedFolders.delete(key);
      }
    }
    this.render();
    this.onLayoutChange(this.getState());
  }

  /** Collapses every prefix folder under the Local branches section. */
  public collapseLocalFolders() {
    const folders = this.list.querySelectorAll<HTMLElement>(
      `.branchPanelFolder:not(.branchPanelSectionHeader)[data-folder^="local/"]`
    );
    for (let i = 0; i < folders.length; i++) {
      const key = folders[i].dataset.folder;
      if (key) {
        this.collapsedFolders.add(key);
      }
    }
    this.render();
    this.onLayoutChange(this.getState());
  }

  private render() {
    this.list.innerHTML = renderBranchPanel({
      options: this.options,
      head: this.head,
      remoteInfo: this.remoteInfo,
      filter: this.filter,
      collapsedFolders: this.collapsedFolders,
      groupsFirst: widgetSettings().branchPanelGroupsFirst,
      flattenSingleChildGroups: widgetSettings().branchPanelFlattenSingleChildGroups,
      defaultBranchUseRemote: this.defaultBranchUseRemote
    });
    this.fitTracking();
  }

  /**
   * Shows a row's upstream label only when it and the branch name both fit
   * whole: a label cut to "= ..." says nothing, so it gives way entirely and
   * the row's tooltip carries it instead. Every label is shown before any is
   * measured, so the layout is read once rather than once per row.
   */
  private fitTracking() {
    const labels = Array.from(this.list.querySelectorAll<HTMLElement>(".branchPanelTracking"));
    labels.forEach((label) => label.classList.remove("hidden"));
    const cut = (element: Element | null) =>
      element !== null && element.scrollWidth > element.clientWidth;
    labels
      .filter((label) => cut(label) || cut(label.parentElement!.querySelector(".branchPanelItemName")))
      .forEach((label) => label.classList.add("hidden"));
  }
}

/**
 * The rows a folder or section header folds: every row after a section's
 * header in its card, or the rows after a folder indented deeper than it. The
 * panel renders its tree flat, so nesting is read back from the indent.
 */
function foldedRows(folder: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];
  const isSection = folder.classList.contains("branchPanelSectionHeader");
  const indent = parseFloat(folder.style.paddingLeft) || 0;
  for (let row = folder.nextElementSibling; row !== null; row = row.nextElementSibling) {
    const element = row as HTMLElement;
    if (!isSection && (parseFloat(element.style.paddingLeft) || 0) <= indent) {
      break;
    }
    rows.push(element);
  }
  return rows;
}

const BRANCH_PANEL_MODE_KEY = "commits.branchPanelMode";
