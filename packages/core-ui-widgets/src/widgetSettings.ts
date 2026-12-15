import type { GitGraphViewState } from "@an-dr/commits-core-protocol/types";

/**
 * The settings the widgets read. The surface composing them hands these over
 * with `configureWidgets` before rendering and again whenever settings change,
 * so no widget reaches for the page's whole settings object.
 */
export type WidgetSettings = Pick<
  GitGraphViewState,
  | "locale"
  | "timeFormat"
  | "fileIcons"
  | "branchPanelGroupsFirst"
  | "branchPanelFlattenSingleChildGroups"
  | "commitPanelAutoTabHeight"
>;

let current: WidgetSettings | null = null;

export function configureWidgets(settings: WidgetSettings): void {
  current = settings;
}

export function widgetSettings(): WidgetSettings {
  if (current === null) {
    throw new Error("Widget settings are read before configureWidgets was called");
  }
  return current;
}
