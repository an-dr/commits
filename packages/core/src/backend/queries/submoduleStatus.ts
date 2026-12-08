import { parseSubmoduleEntries } from "@an-dr/commits-core/data-source/gitOutputParsers";
import type { SubmoduleView } from "@an-dr/commits-core/data-source/models";
import type { SimpleGit } from "simple-git";

/** Every submodule of the repository and how its checkout stands. */
export async function submoduleStatus(git: SimpleGit): Promise<SubmoduleView[]> {
  try {
    return parseSubmoduleEntries(await git.raw(["submodule", "status", "--recursive"]));
  } catch {
    // A repository without submodules, or one Git cannot read, has none to show.
    return [];
  }
}
