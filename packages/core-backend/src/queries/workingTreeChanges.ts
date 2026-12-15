import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import type { SimpleGit } from "simple-git";

import {
  joinUnstagedRenames,
  parseNumStatCounts,
  parseWorkingTreeChanges
} from "../parsers/gitOutputParsers";

/** Beyond this many untracked files, looking for renames would cost more than it tells. */
const MAX_RENAME_CANDIDATES = 1000;

/**
 * Staged and unstaged entries of the working tree, with their line counts.
 *
 * `withEnv` gives a Git instance with extra environment variables, for reading
 * through a scratch index.
 */
export async function workingTreeChanges(
  git: SimpleGit,
  withEnv: (extra: Readonly<Record<string, string>>) => SimpleGit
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
  const changes = parseWorkingTreeChanges(
    status,
    parseNumStatCounts(staged),
    parseNumStatCounts(unstaged)
  );
  return {
    changes: joinUnstagedRenames(changes, await unstagedRenames(git, withEnv, changes)),
    error: null
  };
}

/**
 * The renames among unstaged deletions and untracked files, as a numstat
 * listing. Git compares only files its index knows, so the untracked ones are
 * added to a copy of the index; the repository's own index is never written.
 * Any failure means no renames, which leaves the two rows Git reported.
 */
async function unstagedRenames(
  git: SimpleGit,
  withEnv: (extra: Readonly<Record<string, string>>) => SimpleGit,
  changes: readonly GitWorkingTreeChange[]
): Promise<string> {
  const untracked = changes.filter((c) => c.status === "U").map((c) => c.path);
  const deleted = changes.some((c) => !c.staged && c.status === "D");
  if (!deleted || untracked.length === 0 || untracked.length > MAX_RENAME_CANDIDATES) {
    return "";
  }
  let scratch: string | null = null;
  try {
    scratch = await fs.mkdtemp(path.join(os.tmpdir(), "commits-index-"));
    const index = path.join(scratch, "index");
    const paths = path.join(scratch, "paths");
    const gitDir = (await git.raw(["rev-parse", "--absolute-git-dir"])).trim();
    await fs.copyFile(path.join(gitDir, "index"), index);
    await fs.writeFile(paths, untracked.join("\0"));
    const scratchGit = withEnv({ GIT_INDEX_FILE: index });
    await scratchGit.raw([
      "--literal-pathspecs",
      "add",
      "--intent-to-add",
      `--pathspec-from-file=${paths}`,
      "--pathspec-file-nul"
    ]);
    return await scratchGit.raw(["diff", "--numstat", "--find-renames", "--diff-filter=R", "-z"]);
  } catch {
    return "";
  } finally {
    if (scratch !== null) {
      await fs.rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }
}
