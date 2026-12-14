import { escapeHtml } from "./utils/html";

/** One tab inside a standard icon-and-label tab bar. */
export interface TabBarItem {
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  readonly active?: boolean;
  /** Optional counter badge; omitted when null, undefined, or 0. */
  readonly count?: number | null;
  /** Optional delegated action name for string-rendered views. */
  readonly dataAction?: string;
}

/** Configuration for a standard tab bar. */
export interface TabBarOptions {
  readonly id?: string;
  readonly className?: string;
  readonly items: readonly TabBarItem[];
}

/** Live handle returned by `createTabBar` for DOM-managed views. */
export interface TabBarHandle {
  readonly element: HTMLDivElement;
  setActive(id: string): void;
  setItem(id: string, update: { label?: string; icon?: string; count?: number | null }): void;
}

function renderTabInnerHtml(item: Pick<TabBarItem, "icon" | "label" | "count">): string {
  const countHtml =
    item.count === undefined || item.count === null || item.count === 0
      ? ""
      : `<span class="uiTabCount">${item.count}</span>`;
  return (
    `<span class="uiTabIcon" aria-hidden="true">${item.icon}</span>` +
    `<span class="uiTabLabel">${escapeHtml(item.label)}</span>` +
    countHtml
  );
}

/** Renders a single standard tab button as HTML. */
export function renderTabButtonHtml(item: TabBarItem, tabCount: number): string {
  const active = item.active === true;
  const actionAttr = item.dataAction ? ` data-action="${escapeHtml(item.dataAction)}"` : "";
  return (
    `<button type="button" class="uiTab${active ? " active" : ""}" role="tab"` +
    ` aria-selected="${active ? "true" : "false"}"` +
    ` data-tab="${escapeHtml(item.id)}" data-tabs="${tabCount}"${actionAttr}` +
    ` title="${escapeHtml(item.label)}">` +
    renderTabInnerHtml(item) +
    "</button>"
  );
}

/**
 * Renders a standard tab bar as HTML: every tab carries an icon and text label,
 * and automatically collapses to icon-only when the bar's container is narrow.
 */
export function renderTabBarHtml(options: TabBarOptions): string {
  const idAttr = options.id ? ` id="${escapeHtml(options.id)}"` : "";
  const cls = options.className ? `uiTabs ${escapeHtml(options.className)}` : "uiTabs";
  const count = options.items.length;
  const buttons = options.items.map((item) => renderTabButtonHtml(item, count)).join("");
  return `<div${idAttr} class="${cls}" role="tablist">${buttons}</div>`;
}

/**
 * Creates a live DOM tab bar using the exact same markup and responsive rules
 * as `renderTabBarHtml`.
 */
export function createTabBar(
  options: TabBarOptions,
  onSelect: (id: string) => void
): TabBarHandle {
  const element = document.createElement("div");
  if (options.id) {
    element.id = options.id;
  }
  element.className = options.className ? `uiTabs ${options.className}` : "uiTabs";
  element.setAttribute("role", "tablist");

  const buttons = new Map<string, HTMLButtonElement>();
  const state = new Map<string, { icon: string; label: string; count: number | null }>();
  const tabCount = options.items.length;

  for (const item of options.items) {
    const btn = document.createElement("button");
    btn.type = "button";
    const active = item.active === true;
    btn.className = active ? "uiTab active" : "uiTab";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", active ? "true" : "false");
    btn.dataset.tab = item.id;
    btn.dataset.tabs = String(tabCount);
    if (item.dataAction) {
      btn.dataset.action = item.dataAction;
    }
    btn.title = item.label;
    const entry = { icon: item.icon, label: item.label, count: item.count ?? null };
    btn.innerHTML = renderTabInnerHtml(entry);
    btn.addEventListener("click", () => onSelect(item.id));
    element.appendChild(btn);
    buttons.set(item.id, btn);
    state.set(item.id, entry);
  }

  return {
    element,
    setActive(id: string) {
      for (const [tabId, btn] of buttons) {
        const active = tabId === id;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      }
    },
    setItem(id: string, update) {
      const btn = buttons.get(id);
      const entry = state.get(id);
      if (!btn || !entry) {
        return;
      }
      if (update.icon !== undefined) {
        entry.icon = update.icon;
      }
      if (update.label !== undefined) {
        entry.label = update.label;
        btn.title = update.label;
      }
      if (update.count !== undefined) {
        entry.count = update.count;
      }
      btn.innerHTML = renderTabInnerHtml(entry);
    }
  };
}
