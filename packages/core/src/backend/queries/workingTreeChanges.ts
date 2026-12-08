import type { QueryResult } from "@an-dr/commits-core/backend/types";
import {
  parseNumStatCounts,
  parseWorkingTreeChanges
} from "@an-dr/commits-core/data-source/gitOutputParsers";
import type { SimpleGit } from "simple-git";

/** Staged and unstaged entries of the working tree, with their line counts. */
export async function workingTreeChanges(
  git: SimpleGit
): Promise<QueryResult<"workingTreeChanges">> {
  const numstat = ["diff", "--numstat", "--find-renames", "-z"];
  let status: string;
  try {
    status = await git.raw(["status", "--porcelain=v2", "-z", "--untracked-files=all"]);
  } catch (e: unknown) {
    return { changes: [], error: e instanceof Error ? e.message : String(e) };
  }
  // Counts are decoration: a failed count leaves the entry without numbers.
  const [staged, unstaged] = await Promise.all([
    git.raw([...numstat, "--cached"]).catch(() => ""),
    git.raw(numstat).catch(() => "")
  ]);
  return {
    changes: parseWorkingTreeChanges(
      status,
      parseNumStatCounts(staged),
      parseNumStatCounts(unstaged)
    ),
    error: null
  };
}
