import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";

type CommitFileStats = NonNullable<QueryResult<"commitFileStats">["stats"]>;

/** How many lines a commit adds and deletes in each of its files, or `null` when Git fails. */
export async function commitFileStats(
  git: Pick<SimpleGit, "raw">,
  commitHash: string
): Promise<CommitFileStats | null> {
  if (!/^[0-9a-f]{4,64}$/i.test(commitHash)) {
    return null;
  }
  const args = ["diff-tree", "--numstat", "-r", "-m", "--root", "--find-renames"];
  try {
    return parseFileStats(await git.raw([...args, "--diff-filter=AMDR", commitHash]));
  } catch {
    return null;
  }
}

function parseFileStats(output: string): CommitFileStats {
  const stats: CommitFileStats = {};
  // The first line is the commit. A merge has a list per parent; the first one counts.
  for (const line of output.split(/\r\n|\r|\n/).slice(1)) {
    const columns = line.split("\t");
    if (columns.length !== 3) {
      break;
    }
    const [additions, deletions, name] = columns;
    const path = name.replace(/(.*){.* => (.*)}/, "$1$2").replace(/.* => (.*)/, "$1");
    stats[path] = [parseCount(additions), parseCount(deletions)];
  }
  return stats;
}

/** A binary file has "-" for both. */
function parseCount(text: string): number | null {
  return text === "-" ? null : Number(text);
}
