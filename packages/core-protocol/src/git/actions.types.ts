import type { GitResetMode } from "./git.types";

export type GitCommandStatus = string | null;

type ActionPayloads = {
  /** `force` rewrites a tag that already exists, which is how a tag moves. */
  addTag: {
    tagName: string;
    commitHash: string;
    lightweight: boolean;
    message: string;
    force: boolean;
  };
  checkoutBranch: { branchName: string; remoteBranch: string | null };
  checkoutCommit: { commitHash: string };
  cherrypickCommit: { commitHash: string; parentIndex: number };
  /** `force` repoints a branch that already exists, which is how a branch moves. */
  createBranch: { commitHash: string; branchName: string; force: boolean };
  deleteBranch: { branchName: string; forceDelete: boolean };
  /**
   * Prunes stale local branches: optionally runs `git fetch --all --prune`
   * first, then removes local branches whose upstream is `[gone]` and/or
   * branches already merged into HEAD (never touching HEAD, main, or master).
   */
  pruneLocalBranches: {
    fetchPrune: boolean;
    deleteGone: boolean;
    deleteMerged: boolean;
    forceDeleteGone: boolean;
  };
  deleteTag: { tagName: string };
  /** Moves working-tree files into the index. */
  stageFiles: { files: string[] };
  /** Takes files back out of the index, leaving the working tree alone. */
  unstageFiles: { files: string[] };
  /**
   * Throws away working-tree changes. An untracked file is deleted rather than
   * restored, because Git has no earlier version of it to restore. For a rename
   * that is not staged, `files` holds the untracked new path and `renamedFrom`
   * the old one, which is restored first.
   */
  discardFiles: { files: string[]; untracked: boolean; renamedFrom?: string };
  /**
   * Cleans the working tree according to user-selected checkboxes: optionally
   * stashing first, reverting tracked files to HEAD, removing untracked files,
   * and resetting submodules to their recorded commits.
   */
  cleanWorkingTree: {
    stash: boolean;
    stashMessage: string;
    revertTracked: boolean;
    cleanUntracked: boolean;
    resetSubmodules: boolean;
  };
  /** Commits what is staged, or rewrites the last commit when amending. */
  /** `author` ("Name <email>") overrides the configured identity for this commit only. */
  commitChanges: { message: string; amend: boolean; author?: string };
  /** Writes `user.name` and `user.email` to this repository's config or the global one. */
  setAuthorIdentity: { name: string; email: string; scope: "local" | "global" };
  mergeBranch: { branchName: string; createNewCommit: boolean };
  mergeCommit: { commitHash: string; createNewCommit: boolean };
  pushTag: { tagName: string; remote: string };
  /** `force` pushes with `--force-with-lease`, which refuses to overwrite remote commits not yet fetched. */
  pushBranch: { branchName: string; remote: string; force: boolean };
  addRemote: { name: string; url: string };
  renameRemote: { oldName: string; newName: string };
  removeRemote: { name: string };
  setRemoteUrl: { name: string; url: string };
  /** Sets `remote.pushDefault` (local config), the remote a plain `git push` resolves to when a branch has no upstream. */
  setDefaultRemote: { name: string };
  /**
   * Replays the current branch onto a commit. Only the non-interactive form
   * exists: an interactive rebase needs a terminal to edit its todo list in,
   * and the standalone app has none to hand it to.
   */
  rebase: { commitHash: string; ignoreDate: boolean };
  renameBranch: { oldName: string; newName: string };
  resetToCommit: { commitHash: string; resetMode: GitResetMode };
  revertCommit: { commitHash: string; parentIndex: number };
};

export type ActionRequest = {
  [K in keyof ActionPayloads]: { command: K; repo: string } & ActionPayloads[K];
}[keyof ActionPayloads];

export type ActionResponse = {
  [K in keyof ActionPayloads]: { command: K; status: GitCommandStatus };
}[keyof ActionPayloads];

export type ActionPayload<T extends keyof ActionPayloads> = ActionPayloads[T];
