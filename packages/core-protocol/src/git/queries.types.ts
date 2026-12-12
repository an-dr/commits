import type { GitWorkingTreeChange } from "../models";
import type {
  GitCommitDetails,
  GitCommitNode,
  GitFileChange,
  GitFileChangeType
} from "./git.types";

type QueryPayloads = {
  commitComparison: {
    request: { repo: string; fromHash: string; toHash: string };
    response: { fileChanges: GitFileChange[]; error: string | null };
  };
  commitDetails: {
    request: { repo: string; commitHash: string };
    response: { commitDetails: GitCommitDetails | null };
  };
  fullDiffContent: {
    request: {
      repo: string;
      fromHash: string;
      toHash: string;
      oldFilePath: string;
      newFilePath: string;
      type: GitFileChangeType;
      /**
       * Which side of the index an uncommitted file was clicked on: the staged
       * side compares HEAD with the index, the unstaged side compares the index
       * with the working tree. Ignored for a commit.
       */
      staged?: boolean;
    };
    response: {
      diff: string | null;
      oldContent: string | null;
      newContent: string | null;
      oldExists: boolean;
      newExists: boolean;
    };
  };
  /**
   * Staged and unstaged entries of the working tree. The uncommitted row is not
   * a commit, so its files come from here rather than from commit details.
   */
  workingTreeChanges: {
    request: { repo: string };
    response: { changes: GitWorkingTreeChange[]; error: string | null };
  };
  /**
   * The identity Git commits as here: the effective `user.name` and
   * `user.email`, and the config level each came from (local, global, system),
   * or null when unset.
   */
  authorIdentity: {
    request: { repo: string };
    response: {
      name: string;
      email: string;
      nameScope: string | null;
      emailScope: string | null;
      error: string | null;
    };
  };
  loadBranches: {
    request: { showRemoteBranches: boolean; hard: boolean };
    response: {
      branches: string[];
      head: string | null;
      hard: boolean;
      isRepo: boolean;
      /** Upstream of each local branch that tracks one, by branch name. */
      upstreams?: { [branch: string]: string };
      /** Fetch URL of each remote, by remote name. */
      remotes?: { [remote: string]: string };
      /** `remote.pushDefault` (local config), or null when unset. */
      defaultRemote?: string | null;
      /**
       * Tag names, for the panel's own section. Optional, so a host that does
       * not report them gets the panel without it.
       */
      tags?: string[];
      /** Remote name for each tag known to exist on a remote, by tag name. */
      remoteTags?: { [tag: string]: string };
      /** Ahead/behind counts for HEAD relative to its upstream, when tracked. */
      aheadBehind?: { ahead: number; behind: number } | null;
    };
  };
  loadCommits: {
    request: {
      repo: string;
      branchName: string;
      /** All selected branches; `branchName` is the first for older hosts. */
      branches?: string[];
      maxCommits: number;
      showRemoteBranches: boolean;
      hard: boolean;
    };
    response: {
      commits: GitCommitNode[];
      head: string | null;
      moreCommitsAvailable: boolean;
      hard: boolean;
    };
  };
};

export type QueryRequest = {
  [K in keyof QueryPayloads]: { command: K } & QueryPayloads[K]["request"];
}[keyof QueryPayloads];

export type QueryResponse = {
  [K in keyof QueryPayloads]: { command: K } & QueryPayloads[K]["response"];
}[keyof QueryPayloads];

export type QueryResult<T extends keyof QueryPayloads> = QueryPayloads[T]["response"];
