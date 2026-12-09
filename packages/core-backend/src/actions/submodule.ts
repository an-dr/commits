import type { SimpleGit } from "simple-git";

/**
 * Initializes and checks out every submodule recursively. One command for the
 * whole tree: an uninitialized submodule reveals its own submodules only once
 * it is initialized.
 */
export async function updateSubmodules(git: SimpleGit): Promise<void> {
  await git.raw(["submodule", "update", "--init", "--recursive"]);
}
