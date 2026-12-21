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
 * A submodule entry (gitlink, mode 160000) is restored with `submodule update`
 * when clean, and refused with a clear message when it has uncommitted work of
 * its own.
 */
export async function discardFiles(
  git: SimpleGit,
  input: ActionPayload<"discardFiles">
): Promise<void> {
  if (input.renamedFrom !== undefined) {
    await git.raw(["checkout", "--quiet", "--", ...filesOf([input.renamedFrom])]);
  }
  const files = filesOf(input.files);
  if (input.untracked) {
    await git.raw(["clean", "--quiet", "--force", "--", ...files]);
    return;
  }
  const submodules = await submodulePaths(git, files);
  const regular = files.filter((file) => !submodules.has(file));
  for (const sub of files.filter((file) => submodules.has(file))) {
    const dirty = (await git.raw(["-C", sub, "status", "--porcelain"])).trim();
    if (dirty !== "") {
      throw new Error(
        `Cannot discard submodule '${sub}' because it has uncommitted changes of its own. Commit, stash, or discard them inside the submodule first.`
      );
    }
    await git.raw(["submodule", "update", "--", sub]);
  }
  if (regular.length > 0) {
    await git.raw(["checkout", "--quiet", "--", ...regular]);
  }
}

async function submodulePaths(git: SimpleGit, files: readonly string[]): Promise<Set<string>> {
  const out = await git.raw(["ls-files", "--stage", "-z", "--", ...files]);
  const found = new Set<string>();
  for (const entry of out.split("\0")) {
    if (!entry.startsWith("160000 ")) continue;
    const tab = entry.indexOf("\t");
    if (tab >= 0) found.add(entry.slice(tab + 1));
  }
  return found;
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
