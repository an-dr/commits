import type { QueryResult } from "@an-dr/commits-core-protocol/git";

import type { GitClient } from "../gitClient";

type CommitStats = QueryResult<"commitStats">["stats"];

/** Git is not to download what a partial clone left out; a line count is not worth it. */
const NO_DOWNLOADS = { GIT_NO_LAZY_FETCH: "1" } as const;

/**
 * How many lines each commit adds and deletes. A commit is left out when a
 * partial clone does not have its files.
 */
export async function commitStats(
  client: Pick<GitClient, "withEnv" | "pipe">,
  hashes: readonly string[]
): Promise<CommitStats> {
  const git = client.withEnv(NO_DOWNLOADS);
  const log = (format: string[], commits: readonly string[]) =>
    git.raw(["log", "--no-walk=unsorted", ...format, "--format=%x1e%H", ...commits]);
  try {
    let commits = hashes.filter((hash) => /^[0-9a-f]{4,64}$/i.test(hash));
    const partial = await git
      .raw(["config", "--get-regexp", "^remote\\..*\\.promisor$"])
      .catch(() => "");
    if (partial !== "" && commits.length > 0) {
      // Git waits for seconds at the first missing file, so it never gets to see one.
      const files = parseCommitFiles(await log(["--raw", "--no-abbrev", "--no-renames"], commits));
      const all = [...new Set([...files.values()].flat())];
      const check = await client.pipe(["cat-file", "--batch-check"], all.join("\n"), NO_DOWNLOADS);
      const missing = new Set([...check.matchAll(/^(\w+) missing\r?$/gm)].map(([, id]) => id));
      commits = commits.filter((hash) => files.get(hash)?.every((id) => !missing.has(id)));
    }
    return commits.length === 0 ? {} : parseCommitStats(await log(["--numstat"], commits));
  } catch {
    return {};
  }
}

/** The content each commit of a `--raw` listing changes, before and after, by object id. */
function parseCommitFiles(output: string): Map<string, string[]> {
  const files = new Map<string, string[]>();
  for (const record of output.split("\x1e").slice(1)) {
    const [hash, ...lines] = record.split(/\r?\n/);
    const ids: string[] = [];
    for (const line of lines) {
      const [oldMode, newMode, oldId, newId] = line.slice(1).split(" ");
      // A submodule's commit is not in this repository, and no id is all zeros.
      for (const [mode, id] of [
        [oldMode, oldId],
        [newMode, newId]
      ]) {
        if (line.startsWith(":") && mode !== "160000" && !/^0+$/.test(id)) {
          ids.push(id);
        }
      }
    }
    files.set(hash, ids);
  }
  return files;
}

function parseCommitStats(output: string): CommitStats {
  const stats: CommitStats = {};
  for (const record of output.split("\x1e").slice(1)) {
    const [hash, ...lines] = record.split(/\r?\n/);
    let additions = 0;
    let deletions = 0;
    for (const line of lines) {
      // A binary file has "-" for both.
      const counts = /^(\d+)\t(\d+)\t/.exec(line);
      if (counts !== null) {
        additions += Number(counts[1]);
        deletions += Number(counts[2]);
      }
    }
    stats[hash] = [additions, deletions];
  }
  return stats;
}
