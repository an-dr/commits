import type { GitGraphViewState } from "@an-dr/commits-core-protocol/types";

declare global {
  /** The host's settings for this page; the widgets get theirs through configureWidgets. */
  var viewState: GitGraphViewState;
}

export {};
