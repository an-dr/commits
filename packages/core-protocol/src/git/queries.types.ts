import type { GitWorkingTreeChange } from "../models";
import type { StoredReviewFile } from "../review";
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
    /** Without the changed lines of its files, which `commitFileStats` gives. */
    response: { commitDetails: GitCommitDetails | null };
  };
  /** Counts the changed lines of a commit's files. A partial clone downloads the files for it. */
  commitFileStats: {
    request: { repo: string; commitHash: string };
    response: {
      commitHash: string;
      /** Added and deleted lines by new path, `null` for a binary file; `null` when Git could not count. */
      stats: { [path: string]: readonly [number | null, number | null] } | null;
    };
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
      /** One side is a binary file. It exists, and its content is `null`. */
      binary: boolean;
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
      /** `remote.pushDefault`, or null when unset. */
      defaultRemote?: string | null;
      /**
       * Tag names, for the panel's own section. Optional, so a host that does
       * not report them gets the panel without it.
       */
      tags?: string[];
      /** Ahead/behind counts for HEAD relative to its upstream, when tracked. */
      aheadBehind?: { ahead: number; behind: number } | null;
    };
  };
  /**
   * Review files under `.commits/reviews/`, stored as opaque text and
   * parsed by the page (ADR-027). `requestId` is echoed back, so the page can
   * match each answer to its request. `export` writes the agent to-do at the
   * repository root and any other Markdown under `.commits/exports/`.
   */
  reviewStore: {
    request: { repo: string; requestId: number } & (
      | { op: "list" }
      | { op: "write"; id: string; content: string }
      | { op: "delete"; id: string }
      | { op: "export"; fileName: string; content: string }
    );
    response: {
      requestId: number;
      op: string;
      files?: StoredReviewFile[];
      /** Where an export was written, relative to the repository. */
      path?: string;
      error: string | null;
    };
  };
  /**
   * The Git reads reviews need beyond diffs: the files at a commit, the commits
   * of a range (`base..head`, at most 5000), resolving a ref, a merge base,
   * ancestry, the heads of all local branches, the files a range changes, and
   * one file's content at a commit. The review view uses these instead of
   * `commitComparison` and `fullDiffContent`, whose answers the graph view
   * consumes.
   */
  reviewGit: {
    request: { repo: string; requestId: number } & (
      | { op: "tree"; hash: string }
      | { op: "range"; base: string; head: string }
      | { op: "resolve"; ref: string }
      | { op: "mergeBase"; a: string; b: string }
      | { op: "isAncestor"; ancestor: string; descendant: string }
      | { op: "heads" }
      | { op: "files"; base: string; head: string }
      | { op: "show"; hash: string; path: string }
      | { op: "author" }
    );
    response: {
      requestId: number;
      op: string;
      paths?: string[];
      hashes?: string[];
      hash?: string | null;
      result?: boolean;
      heads?: { [branch: string]: string };
      fileChanges?: GitFileChange[];
      /** File content at a commit; null when the file does not exist there or is binary. */
      content?: string | null;
      /** Git `user.name`, or an empty string when unset. */
      name?: string;
      error: string | null;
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
      /** Without `additions` and `deletions`, which `commitStats` gives. */
      commits: GitCommitNode[];
      head: string | null;
      moreCommitsAvailable: boolean;
      hard: boolean;
      /** Why Git could not list the commits; `commits` is empty then. */
      error?: string;
    };
  };
  /** Counts the changed lines of commits. */
  commitStats: {
    request: {
      repo: string;
      requestId: number;
      hashes: readonly string[];
      /** Downloads the files a partial clone left out, instead of leaving their commits out. */
      download?: boolean;
    };
    response: {
      requestId: number;
      /** Added and deleted lines, by commit hash; without the commits that could not be counted. */
      stats: { [hash: string]: readonly [number, number] };
    };
  };
  /** Asks the remote for its tags, apart from `loadBranches` because the network can be slow. */
  remoteTags: {
    request: { repo: string };
    response: {
      repo: string;
      /** The remote that has each tag, by tag name; `null` when it is not known. */
      tags: { [tag: string]: string } | null;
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
