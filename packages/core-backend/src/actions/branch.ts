import type { ActionPayload } from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";

/** Creates a branch at a commit, or repoints an existing one when forced. */
export async function createBranch(
  git: SimpleGit,
  input: ActionPayload<"createBranch">
): Promise<void> {
  const args = ["branch"];
  if (input.force) {
    args.push("-f");
  }
  args.push(input.branchName, input.commitHash);
  await git.raw(args);
}

export async function deleteBranch(
  git: SimpleGit,
  input: ActionPayload<"deleteBranch">
): Promise<void> {
  await git.deleteLocalBranch(input.branchName, input.forceDelete);
}

/**
 * Prunes stale local branches: optionally fetches with `--prune` first, then
 * deletes branches whose remote is `[gone]` and/or branches already merged
 * into HEAD (never touching HEAD, main, or master).
 */
export async function pruneLocalBranches(
  git: SimpleGit,
  input: ActionPayload<"pruneLocalBranches">
): Promise<void> {
  if (input.fetchPrune) {
    await git.raw(["fetch", "--all", "--prune"]);
  }
  if (!input.deleteGone && !input.deleteMerged) {
    return;
  }
  const currentBranch = (await git.raw(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const toDelete = new Map<string, boolean>();

  if (input.deleteGone) {
    const out = await git.raw([
      "for-each-ref",
      "--format=%(refname:short)\t%(upstream:track)",
      "refs/heads"
    ]);
    for (const line of out.split(/\r?\n/)) {
      const [branchRaw, trackRaw] = line.split("\t");
      const branch = (branchRaw ?? "").trim();
      const track = (trackRaw ?? "").trim();
      if (branch !== "" && branch !== currentBranch && track === "[gone]") {
        toDelete.set(branch, input.forceDeleteGone);
      }
    }
  }

  if (input.deleteMerged) {
    const out = await git.raw(["branch", "--merged", "HEAD", "--format=%(refname:short)"]);
    for (const line of out.split(/\r?\n/)) {
      const branch = line.trim();
      if (
        branch !== "" &&
        branch !== currentBranch &&
        branch !== "main" &&
        branch !== "master" &&
        !toDelete.has(branch)
      ) {
        toDelete.set(branch, false);
      }
    }
  }

  const failures: string[] = [];
  for (const [branch, force] of toDelete) {
    try {
      await git.deleteLocalBranch(branch, force);
    } catch (error) {
      failures.push(`${branch}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(failures.join("\n"));
  }
}

export async function renameBranch(
  git: SimpleGit,
  input: ActionPayload<"renameBranch">
): Promise<void> {
  await git.raw(["branch", "-m", input.oldName, input.newName]);
}

export async function checkoutBranch(
  git: SimpleGit,
  input: ActionPayload<"checkoutBranch">
): Promise<void> {
  if (input.remoteBranch === null) {
    await git.checkout(input.branchName);
  } else {
    await git.checkoutBranch(input.branchName, input.remoteBranch);
  }
}
