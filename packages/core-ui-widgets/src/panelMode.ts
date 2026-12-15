/**
 * How a side panel takes its place: pinned beside the content, auto-hidden
 * until the pointer reaches its edge, or hidden. The branch panel, the files
 * panel and the Review sidebar all cycle through the same three modes.
 */
export type PanelMode = "pinned" | "auto" | "hidden";

/** The mode a toggle click moves to: pinned, then auto-hide, then hidden. */
export function nextPanelMode(mode: PanelMode): PanelMode {
  return mode === "pinned" ? "auto" : mode === "auto" ? "hidden" : "pinned";
}

export function isPanelMode(value: unknown): value is PanelMode {
  return value === "pinned" || value === "auto" || value === "hidden";
}

/** The mode saved under `key`, or the one the older hidden flag implies. */
export function readPanelMode(key: string, fallbackHidden: boolean): PanelMode {
  try {
    const saved = localStorage.getItem(key);
    if (isPanelMode(saved)) return saved;
  } catch {
    // A page without storage starts from the saved layout's flag.
  }
  return fallbackHidden ? "hidden" : "pinned";
}

export function savePanelMode(key: string, mode: PanelMode): void {
  try {
    localStorage.setItem(key, mode);
  } catch {
    // A page without storage starts from the saved layout's flag next time.
  }
}
