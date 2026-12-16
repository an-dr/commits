/* Git Data Model Types */

export type GitRef = {
  hash: string;
  name: string;
  type: "head" | "tag" | "remote";
};

export type GitRefData = {
  head: string | null;
  refs: GitRef[];
};

export type GitCommitNode = {
  hash: string;
  parentHashes: string[];
  author: string;
  email: string;
  date: number;
  message: string;
  refs: GitRef[];
  additions?: number;
  deletions?: number;
};

export type GitLogEntry = {
  hash: string;
  parentHashes: string[];
  author: string;
  email: string;
  date: number;
  message: string;
};

export type GitFileChange = {
  oldFilePath: string;
  newFilePath: string;
  type: GitFileChangeType;
  /** Left out while the lines are not counted; `null` for a binary file, which has none. */
  additions?: number | null;
  deletions?: number | null;
};

export type GitCommitDetails = {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  date: number;
  committer: string;
  body: string;
  fileChanges: GitFileChange[];
};

export type GitFileChangeType = "A" | "M" | "D" | "R";
export type DateType = "Author Date" | "Commit Date";
export type GitResetMode = "soft" | "mixed" | "hard";

export type RepoInProgressType = "rebase" | "merge" | "cherry-pick" | "revert";

/** How far a multi-commit rebase has got. */
export interface RebaseProgress {
  readonly current: number;
  readonly total: number;
}

/** Which branch a rebase is replaying, and onto what. */
export interface RebaseContext {
  readonly branch: string | null;
  readonly onto: string | null;
}

/** Working-tree totals shown alongside the in-progress state. */
export interface WorkingTreeStatus {
  readonly changed: number;
  readonly staged: number;
  readonly conflicts: number;
  readonly untracked: number;
}

export interface RepoInProgressState {
  readonly type: RepoInProgressType;
  readonly subject: string | null;
  readonly rebaseProgress: RebaseProgress | null;
  readonly rebaseContext: RebaseContext | null;
  readonly workingTreeStatus: WorkingTreeStatus | null;
}

/**
 * Repository access this query needs.
 *
 * Injected rather than taken as a Git client so the parsing below is testable
 * without a repository in each of the four in-progress states.
 */
