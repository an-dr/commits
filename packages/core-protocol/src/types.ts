import type { AgentInstructionsAction, AgentReport } from "./agentReport";
import type {
  RepoInProgressState,
  ActionRequest,
  ActionResponse,
  GitFileChangeType,
  QueryRequest,
  QueryResponse
} from "./git";
import type {
  SubmoduleState,
  SubmoduleView
} from "./models";

export type GitRepoSet = { [repo: string]: GitRepoState };
export type GitRepoState = {
  /** Indentation level in the repo selector. Omitted when the host has no
   *  opinion, which leaves the view to infer nesting from the paths. */
  depth?: number;
  /** For a row that is a submodule of the row above it: how its checkout
   *  stands against the commit its parent records. Absent for a repository
   *  that is nobody's submodule, which is what leaves the row unmarked. */
  submodule?: SubmoduleState;
};

/**
 * One external tool the view may offer, as the host has configured it.
 *
 * Desktop-only, like `timeFormat`: a host that configures no tools sends none,
 * and the view then shows no Open in button at all.
 */
export type ToolView = {
  name: string;
  command: string;
  /** Arguments for opening the repository; empty means the tool is not offered. */
  openArgs: readonly string[];
  /** Arguments for diffing one file; empty means the tool cannot diff. */
  diffArgs: readonly string[];
};

export type GitGraphViewState = {
  committedVisual: "Avatar" | "Initials";
  avatarMode: "Auto (Fetched then Pattern)" | "Fetched Only" | "Procedural Pattern" | "Disabled";
  avatarSize: "Normal" | "Small";
  avatarShape: "Circle" | "Square";
  /** Hour cycle for the compact commit-date column; "system" follows the display locale. */
  timeFormat: "system" | "12h" | "24h";
  fetchAvatars: boolean;
  fileIcons: Record<string, string>;
  uiDensity: "Big" | "Normal" | "Compact";
  refreshShortcutKey: string | null;
  branchPanelGroupsFirst: boolean;
  commitPanelAutoTabHeight?: number;
  experimentalNewGraphVisual?: boolean;
  branchPanelFlattenSingleChildGroups: boolean;
  confirmAbortRepoInProgress: boolean;
  columnVisibility: ColumnVisibility;
  diffDisplay?: "Size" | "Numbers";
  diffSizeLimits: DiffSizeLimits;
  graphColours: string[];
  graphStyle: GraphStyle;
  initialLoadCommits: number;
  lastActiveRepo: string | null;
  loadMoreCommits: number;
  /** VS Code display language (vscode.env.language), used for Intl date formatting */
  locale: string;
  repos: GitRepoSet;
  showCurrentBranchByDefault: boolean;
  /** External tools, in the order the Open in button offers them. */
  tools?: readonly ToolView[];
};

export type Avatar = {
  image: string;
  timestamp: number;
  identicon: boolean;
};
export type AvatarCache = { [email: string]: Avatar };

export type GraphStyle = "rounded" | "angular";

/* Infrastructure Request / Response Messages */

export type RequestFetchAvatar = {
  command: "fetchAvatar";
  repo: string;
  email: string;
  commits: string[];
};
export type ResponseFetchAvatar = {
  command: "fetchAvatar";
  email: string;
  image: string;
};

export type RequestSelectRepo = {
  command: "selectRepo";
  repo: string;
};

/** Runs a remote operation the extension host already implements. */
export type RequestRemoteOperation = {
  command: "remoteOperation";
  operation: "fetch" | "pull" | "push";
};
/** `status` is null on success, an error message otherwise -- same convention as `ResponseInProgressAction`. */
export type ResponseRemoteOperation = {
  command: "remoteOperation";
  operation: "fetch" | "pull" | "push";
  status: string | null;
};

/** Pulls one specific remote branch into the current branch (`git pull <remote> <branchName>`). */
export type RequestPullBranch = {
  command: "pullBranch";
  repo: string;
  remote: string;
  branchName: string;
};
export type ResponsePullBranch = {
  command: "pullBranch";
  status: string | null;
};

/** Deletes a branch on its remote (`git push <remote> --delete <branchName>`). */
export type RequestDeleteRemoteBranch = {
  command: "deleteRemoteBranch";
  repo: string;
  remote: string;
  branchName: string;
};
export type ResponseDeleteRemoteBranch = {
  command: "deleteRemoteBranch";
  status: string | null;
};

export type RequestLoadRepos = {
  command: "loadRepos";
  check: boolean;
};
export type ResponseLoadRepos = {
  command: "loadRepos";
  repos: GitRepoSet;
  lastActiveRepo: string | null;
};

export type RequestSaveRepoState = {
  command: "saveRepoState";
  repo: string;
  state: GitRepoState;
};

/** The optional columns of the commit table, in display order. */
export const COMMIT_TABLE_COLUMNS = ["Diff", "Committed", "ID"] as const;
/**
 * The changed-line counts above which the Diff column moves a commit from S
 * to M, M to L, and L to XL.
 */
export interface DiffSizeLimits {
  smallToMedium: number;
  mediumToLarge: number;
  largeToXl: number;
}

export const DEFAULT_DIFF_SIZE_LIMITS: DiffSizeLimits = { smallToMedium: 100, mediumToLarge: 400, largeToXl: 1000 };

export type CommitTableColumn = (typeof COMMIT_TABLE_COLUMNS)[number];
/** Which optional commit table columns are shown; an absent Diff means shown. */
export type ColumnVisibility = { Diff?: boolean; Committed: boolean; ID: boolean };

/** Saves the commit table's column choice to the host's settings. */
export type RequestSetColumnVisibility = {
  command: "setColumnVisibility";
  visibility: ColumnVisibility;
};

export type RequestCopyToClipboard = {
  command: "copyToClipboard";
  type: string;
  data: string;
};
export type ResponseCopyToClipboard = {
  command: "copyToClipboard";
  type: string;
  success: boolean;
};

export type RequestViewDiff = {
  command: "viewDiff";
  repo: string;
  commitHash: string;
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
};
export type ResponseViewDiff = {
  command: "viewDiff";
  success: boolean;
};

export type RequestUtilityAction =
  | {
      command: "archive";
      repo: string;
      ref: string;
    }
  | {
      command: "viewSubmoduleDiff";
      repo: string;
      fromHash: string;
      toHash: string;
      filePath: string;
    }
  | { command: "viewScm" }
  | {
      command: "viewFileAtRevision";
      repo: string;
      hash: string;
      filePath: string;
    }
  | {
      command: "openFile";
      repo: string;
      filePath: string;
      hash: string | null;
    }
  | {
      command: "openExternalUrl";
      url: string;
      type?: string;
    }
  | { command: "openExtensionSettings" }
  | {
      command: "getRelativeTimeDiff";
      unixTimestamp: number;
    };

export type ResponseUtilityAction =
  | {
      command: Exclude<RequestUtilityAction["command"], "getRelativeTimeDiff">;
      error: string | null;
    }
  | {
      command: "getRelativeTimeDiff";
      value: string;
    };

export type ResponseRefresh = {
  command: "refresh";
  /**
   * How much to reread. Absent means everything, which is what a host that
   * does not distinguish the two sends. "worktree" leaves history alone, for a
   * change that cannot have moved it.
   */
  scope?: "all" | "worktree";
};

/**
 * Asks for every submodule of the open repository and how each one stands.
 *
 * Sent alongside `repoInProgress` on each refresh, for the same reason: a
 * `git submodule add` or a branch switch that moves a submodule pointer
 * happens outside the panel as often as inside it.
 */
export type RequestSubmoduleStatus = { command: "submoduleStatus" };
export type ResponseSubmoduleStatus = {
  command: "submoduleStatus";
  repo: string;
  submodules: readonly SubmoduleView[];
};

/**
 * Initializes and checks out every submodule recursively
 * (`git submodule update --init --recursive`).
 *
 * One command for the whole tree rather than a per-submodule request: a
 * submodule that was never initialized reveals its own submodules only once it
 * is, so a caller working through a list would always be one round trip behind
 * the tree it is trying to complete.
 */
export type RequestSubmoduleUpdate = { command: "submoduleUpdate"; repo?: string };
/** `status` is null on success, Git's own failure words otherwise. */
export type ResponseSubmoduleUpdate = {
  command: "submoduleUpdate";
  status: string | null;
};

/** Asks for the operation the repository is part-way through. */
export type RequestRepoInProgress = { command: "repoInProgress" };
export type RequestInProgressAction = {
  command: "inProgressAction";
  operationType: RepoInProgressState["type"];
  action: "continue" | "abort";
};

/**
 * Runs one of the user's configured external tools.
 *
 * `args` is an argument vector the host hands the program unchanged, so the
 * page expands `{repo}` -- the only placeholder it can resolve -- before
 * sending, and leaves `{left}` and `{right}` to the host, which is where the
 * two revisions of a diff become files on disk.
 */
export type RequestRunTool = {
  command: "runTool";
  repo: string;
  program: string;
  args: string[];
  /**
   * The file and the two revisions to compare, for a diff tool.
   *
   * Both paths travel because a renamed file has a different name on each
   * side, and `type` because an added file has no old revision and a deleted
   * one no new revision -- that side is handed to the tool as an empty file,
   * which is what it is being compared against.
   */
  diff?: {
    oldFilePath: string;
    newFilePath: string;
    fromHash: string;
    toHash: string;
    type: GitFileChangeType;
  };
};

/** Whether the tool started; a message says why it did not. */
export type ResponseRunTool = {
  command: "runTool";
  status: string | null;
};

/** A view that covers the graph until the reader goes back. */
export type CoveringView = "review" | "reviews" | "progress";

/**
 * Sent when a view opens over the graph and when it closes. A host that
 * rebuilds a hidden page, the VS Code extension, then keeps it.
 */
export type RequestViewOpen = { command: "viewOpen"; view: CoveringView; open: boolean };

/** Asks what an AI agent reports in the open repository. The host also sends the answer whenever it changes. */
export type RequestAgentProgress = { command: "agentProgress" };
export type ResponseAgentProgress = {
  command: "agentProgress";
  report: AgentReport;
};

/** Installs, updates, or removes the Commits AI instructions section in the open repository's AGENTS.md. */
export type RequestAgentInstructions = {
  command: "agentInstructions";
  action: AgentInstructionsAction;
};
export type ResponseAgentInstructions = {
  command: "agentInstructions";
  status: string | null;
};

/** A view over the graph that is asked for outside the page that shows it. */
export type AskedView =
  | { readonly view: "review"; readonly review: string }
  | { readonly view: "reviews" | "progress" };

/**
 * A page without these views, the sidebar of the VS Code extension, asks the
 * host to show one in the Commits tab; the host passes it on to that page.
 */
export type RequestShowView = { command: "showView" } & AskedView;
export type ResponseShowView = { command: "showView" } & AskedView;

/** Sent to every surface after a review file was written or deleted, so marks refresh. */
export type ResponseReviewsChanged = { command: "reviewsChanged" };

export type RequestMessage =
  | RequestRepoInProgress
  | RequestViewOpen
  | RequestAgentProgress
  | RequestAgentInstructions
  | RequestShowView
  | RequestSubmoduleStatus
  | RequestSubmoduleUpdate
  | RequestInProgressAction
  | ActionRequest
  | QueryRequest
  | RequestFetchAvatar
  | RequestSelectRepo
  | RequestRemoteOperation
  | RequestPullBranch
  | RequestDeleteRemoteBranch
  | RequestLoadRepos
  | RequestSaveRepoState
  | RequestCopyToClipboard
  | RequestSetColumnVisibility
  | RequestViewDiff
  | RequestRunTool
  | RequestUtilityAction;

/** The operation the repository is part-way through, or null when none is. */
export type ResponseRepoInProgress = {
  command: "repoInProgress";
  state: RepoInProgressState | null;
};
export type ResponseInProgressAction = {
  command: "inProgressAction";
  status: string | null;
};

export type ResponseMessage =
  | ResponseRepoInProgress
  | ResponseSubmoduleStatus
  | ResponseSubmoduleUpdate
  | ResponseInProgressAction
  | ActionResponse
  | QueryResponse
  | ResponseFetchAvatar
  | ResponseLoadRepos
  | ResponseCopyToClipboard
  | ResponseViewDiff
  | ResponseRunTool
  | ResponseUtilityAction
  | ResponseRefresh
  | ResponseRemoteOperation
  | ResponsePullBranch
  | ResponseDeleteRemoteBranch
  | ResponseReviewsChanged
  | ResponseAgentProgress
  | ResponseAgentInstructions
  | ResponseShowView;
