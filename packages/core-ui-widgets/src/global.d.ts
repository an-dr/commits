import type { GitCommitDetails, GitCommitNode } from "@an-dr/commits-core-protocol/git";
import * as GG from "@an-dr/commits-core-protocol/types";

declare global {
  function acquireVsCodeApi(): {
    getState(): WebViewState | null;
    postMessage(message: GG.RequestMessage): void;
    setState(state: WebViewState): void;
  };

  var viewState: GG.GitGraphViewState;

  interface Config {
    autoCenterCommitDetailsView: boolean;
    committedVisual: "Avatar" | "Initials";
    avatarMode: "Auto (Fetched then Pattern)" | "Fetched Only" | "Procedural Pattern" | "Disabled";
    avatarSize: "Normal" | "Small";
    avatarShape: "Circle" | "Square";
    fetchAvatars: boolean;
    graphColours: string[];
    graphStyle: "rounded" | "angular";
    grid: { x: number; y: number; offsetX: number; offsetY: number; expandY: number };
    initialLoadCommits: number;
    loadMoreCommits: number;
    showCurrentBranchByDefault: boolean;
  }

  interface ContextMenuItem {
    title: string;
    onClick: () => void;
  }

  type ContextMenuElement = ContextMenuItem | null;

  interface DialogTextInput {
    type: "text";
    name: string;
    default: string;
    placeholder: string | null;
  }
  interface DialogTextRefInput {
    type: "text-ref";
    name: string;
    default: string;
  }
  interface DialogSelectInput {
    type: "select";
    name: string;
    options: { name: string; value: string }[];
    default: string;
  }
  interface DialogCheckboxInput {
    type: "checkbox";
    name: string;
    value: boolean;
  }
  type DialogInput = DialogTextInput | DialogTextRefInput | DialogSelectInput | DialogCheckboxInput;
  type DialogInputValue = string | boolean;

  interface ExpandedCommit {
    id: number;
    hash: string;
    srcElem: HTMLElement | null;
    commitDetails: GitCommitDetails | null;
    fileTree: GitFolder | null;
  }

  interface GitFile {
    type: "file";
    name: string;
    index: number;
  }

  interface GitFolder {
    type: "folder";
    name: string;
    folderPath: string;
    contents: GitFolderContents;
    open: boolean;
  }

  type GitFolderOrFile = GitFolder | GitFile;
  type GitFolderContents = { [name: string]: GitFolderOrFile };

  interface Point {
    x: number;
    y: number;
  }
  interface Line {
    p1: Point;
    p2: Point;
    lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
    dashed: boolean; // TRUE => the edge skips commits a filter is hiding
  }

  interface Pixel {
    x: number;
    y: number;
  }
  interface PlacedLine {
    p1: Pixel;
    p2: Pixel;
    isCommitted: boolean;
    lockedFirst: boolean; // TRUE => The line is locked to p1, FALSE => The line is locked to p2
    dashed: boolean; // TRUE => the edge skips commits a filter is hiding
  }

  type AvatarImageCollection = { [email: string]: string };

  interface WebViewState {
    gitRepos: GG.GitRepoSet;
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
    expandedCommit: ExpandedCommit | null;
    /** Absent in state saved before the changed-files panel existed. */
    filesPanelWidth?: number;
    /** Absent in state saved before the panel became toggle-driven. */
    filesPanelHidden?: boolean;
    /** Absent in state saved before the branch panel existed. */
    branchPanel?: import("./branchPanel").BranchPanelState;
    /** Absent in state saved before the full diff panel existed. */
    fullDiffPanel?: import("./fullDiffPanel").FullDiffPanelState;
  }
}

export as namespace GG;
export = GG;
