import { authorIdentityArgs } from "../parsers/gitOutputParsers";
import type { ActionPayload } from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";

/**
 * Working-tree mutations of the changes panel, for hosts that drive Git through
 * simple-git. Each is one bounded Git command, and file lists always follow
 * `--`, so a path can never be read as an option.
 */

function filesOf(files: readonly string[]): string[] {
  const named = files.filter((file) => file !== "");
  if (named.length === 0) {
    throw new Error("Nothing to do.");
  }
  return named;
}

export async function stageFiles(git: SimpleGit, input: ActionPayload<"stageFiles">): Promise<void> {
  await git.raw(["add", "--", ...filesOf(input.files)]);
}

/** `reset` leaves the working tree untouched, which is what unstaging means. */
export async function unstageFiles(
  git: SimpleGit,
  input: ActionPayload<"unstageFiles">
): Promise<void> {
  await git.raw(["reset", "--quiet", "HEAD", "--", ...filesOf(input.files)]);
}

/**
 * Restores files from the index, so anything already staged survives; an
 * untracked file has no earlier version, so it is removed instead. The old path
 * of a rename comes back before the new one goes, so a failure loses nothing.
 */
export async function discardFiles(
  git: SimpleGit,
  input: ActionPayload<"discardFiles">
): Promise<void> {
  if (input.renamedFrom !== undefined) {
    await git.raw(["checkout", "--quiet", "--", ...filesOf([input.renamedFrom])]);
  }
  const command = input.untracked ? ["clean", "--quiet", "--force"] : ["checkout", "--quiet"];
  await git.raw([...command, "--", ...filesOf(input.files)]);
}

/**
 * Cleans the working tree according to selected options: optional stash first,
 * revert tracked files to HEAD, clean untracked files, and reset submodules.
 */
export async function cleanWorkingTree(
  git: SimpleGit,
  input: ActionPayload<"cleanWorkingTree">
): Promise<void> {
  if (input.stash) {
    const args = ["stash", "push"];
    if (input.cleanUntracked) {
      args.push("--include-untracked");
    }
    const msg = input.stashMessage.trim();
    if (msg !== "") {
      args.push("--message", msg);
    }
    await git.raw(args);
  }
  if (input.revertTracked) {
    await git.raw(["reset", "--hard", "HEAD"]);
  }
  if (input.cleanUntracked) {
    await git.raw(["clean", "-fd"]);
  }
  if (input.resetSubmodules) {
    await git.raw(["submodule", "update", "--init", "--recursive", "--force"]);
  }
}

export async function commitChanges(
  git: SimpleGit,
  input: ActionPayload<"commitChanges">
): Promise<void> {
  const message = input.message.trim();
  if (message === "") {
    throw new Error("A commit needs a message.");
  }
  await git.raw([
    "commit",
    ...(input.amend ? ["--amend"] : []),
    ...(input.author !== undefined && input.author.trim() !== "" ? ["--author", input.author.trim()] : []),
    "--message",
    message
  ]);
}

/** Writes the commit identity at the requested config level. */
export async function setAuthorIdentity(
  git: SimpleGit,
  input: ActionPayload<"setAuthorIdentity">
): Promise<void> {
  for (const args of authorIdentityArgs(input.name.trim(), input.email.trim(), input.scope)) {
    await git.raw(args);
  }
}
