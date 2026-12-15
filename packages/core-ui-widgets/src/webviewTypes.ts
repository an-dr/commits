/**
 * Types the webview widgets share with the pages that host them: the page
 * configuration, menu and dialog entries, the file tree, graph geometry, and
 * the state a page keeps across reloads.
 */
import type { GitCommitNode } from "@an-dr/commits-core-protocol/git";
import type { GitRepoSet } from "@an-dr/commits-core-protocol/types";
import type { BranchPanelState } from "./branchPanel";
import type { FullDiffPanelState } from "./fullDiffPanel";

export interface Config {
  committedVisual: "Avatar" | "Initials";
  avatarMode: "Auto (Fetched then Pattern)" | "Fetched Only" | "Procedural Pattern" | "Disabled";
  avatarSize: "Normal" | "Small";
  avatarShape: "Circle" | "Square";
  fetchAvatars: boolean;
  graphColours: string[];
  graphStyle: "rounded" | "angular";
  grid: { x: number; y: number; offsetX: number; offsetY: number };
  initialLoadCommits: number;
  loadMoreCommits: number;
  showCurrentBranchByDefault: boolean;
}

export interface ContextMenuItem {
  title: string;
  onClick: () => void;
}

export type ContextMenuElement = ContextMenuItem | null;

export interface DialogTextInput {
  type: "text";
  name: string;
  default: string;
  placeholder: string | null;
}
export interface DialogTextRefInput {
  type: "text-ref";
  name: string;
  default: string;
}
export interface DialogSelectInput {
  type: "select";
  name: string;
  options: { name: string; value: string }[];
  default: string;
}
export interface DialogCheckboxInput {
  type: "checkbox";
  name: string;
  value: boolean;
}
export type DialogInput = DialogTextInput | DialogTextRefInput | DialogSelectInput | DialogCheckboxInput;
export type DialogInputValue = string | boolean;

export interface GitFile {
  type: "file";
  name: string;
  index: number;
}

export interface GitFolder {
  type: "folder";
  name: string;
  folderPath: string;
  contents: GitFolderContents;
  open: boolean;
}

export type GitFolderOrFile = GitFolder | GitFile;
export type GitFolderContents = { [name: string]: GitFolderOrFile };

export interface Point {
  x: number;
  y: number;
}
export interface Line {
  p1: Point;
  p2: Point;
  lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
  dashed: boolean; // TRUE => the edge skips commits a filter is hiding
}

export interface Pixel {
  x: number;
  y: number;
}
export interface PlacedLine {
  p1: Pixel;
  p2: Pixel;
  isCommitted: boolean;
  lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
  dashed: boolean; // TRUE => the edge skips commits a filter is hiding
}

export type AvatarImageCollection = { [email: string]: string };

export interface WebViewState {
  gitRepos: GitRepoSet;
  gitBranches: string[];
  gitBranchHead: string | null;
  commits: GitCommitNode[];
  commitHead: string | null;
  avatars: AvatarImageCollection;
  currentBranch: string | null;
  /** Every selected branch; `currentBranch` mirrors the first entry. */
  currentBranches: string[];
  currentRepo: string;
  moreCommitsAvailable: boolean;
  maxCommits: number;
  showRemoteBranches: boolean;
  /** Absent in state saved before the changed-files panel existed. */
  filesPanelWidth?: number;
  /** Whether the details area folds a commit's description away. */
  ncdBodyCollapsed?: boolean;
  /** How the file card lays out its files. */
  filesLayout?: "tree" | "list";
  /** Absent in state saved before the panel became toggle-driven. */
  filesPanelHidden?: boolean;
  /** Absent in state saved before the branch panel existed. */
  branchPanel?: BranchPanelState;
  /** Absent in state saved before the full diff panel existed. */
  fullDiffPanel?: FullDiffPanelState;
}
