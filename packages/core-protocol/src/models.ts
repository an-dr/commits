/** The checked-out revision and upstream state of a repository. */
export interface HeadInfo {
  readonly branchName: string;
  readonly headHash: string | null;
  readonly upstreamRemote: string | null;
  readonly upstreamRef: string | null;
  readonly remoteNames: string[];
}

/** A staged or unstaged working-tree entry. */
export interface GitWorkingTreeChange {
  readonly path: string;
  readonly oldPath?: string;
  /** `C`: unmerged, still holding a conflict. */
  readonly status: "A" | "M" | "D" | "R" | "U" | "C";
  readonly staged: boolean;
  /**
   * Set on a staged rename whose file was edited again: one row stands for both
   * sides of the index, and its counts add them up.
   */
  readonly editedSinceStaged?: true;
  readonly additions: number | null;
  readonly deletions: number | null;
  readonly submodule: null;
}

/** Working-tree totals used by compact status surfaces. */
export interface GitChangeCounts {
  readonly modified: number;
  readonly deleted: number;
}

/** Authorship of one blamed line. */
export interface BlameLineInfo {
  readonly author: string;
  readonly authorEmail: string;
  readonly authorTime: number;
  readonly committed: boolean;
  readonly hash: string;
  readonly summary: string;
}

/**
 * How one submodule's checkout stands against the commit its parent records,
 * as the leading character of `git submodule status` reports it.
 *
 * "uninitialized" is the one that costs the user real time: the folder is
 * empty, so a build fails for a reason that names a missing file rather than a
 * missing submodule.
 */
export type SubmoduleState = "uninitialized" | "outOfDate" | "conflicted" | "upToDate";

/** One submodule of the open repository, by root-relative path. */
export type SubmoduleView = {
  readonly path: string;
  readonly state: SubmoduleState;
};
