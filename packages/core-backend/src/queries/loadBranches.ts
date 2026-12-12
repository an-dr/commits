import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import { isGitRepository } from "../utils/git";
import { parseRemotes, parseUpstreams } from "../parsers/gitOutputParsers";
import type { SimpleGit } from "simple-git";

type LoadBranchesInput = {
  showRemoteBranches: boolean;
  hard: boolean;
  currentRepo: string;
  gitPath: string;
};

export async function loadBranches(
  git: SimpleGit,
  input: LoadBranchesInput
): Promise<QueryResult<"loadBranches">> {
  const { showRemoteBranches, hard, currentRepo, gitPath } = input;

  let branches: string[];
  let head: string | null;
  let error: boolean;

  try {
    const summary = await (showRemoteBranches ? git.branch() : git.branchLocal());
    head = summary.detached ? null : summary.current || null;
    branches = head ? [head, ...summary.all.filter((b) => b !== head)] : [...summary.all];
    error = false;
  } catch {
    branches = [];
    head = null;
    error = true;
  }

  const isRepo = error ? await isGitRepository(currentRepo, gitPath) : true;

  if (error) {
    return { branches, head, hard, isRepo };
  }
  return { branches, head, hard, isRepo, ...(await readPanelDetails(git)) };
}

/**
 * What the branch panel shows beside the names: each branch's upstream, each
 * remote's fetch URL, the default push remote, and the tags. Each read is
 * optional decoration, so a failed one leaves its field empty.
 */
async function readPanelDetails(git: SimpleGit) {
  const read = (args: string[]) => git.raw(args).catch(() => "");
  const [upstreams, remotes, defaultRemote, tags, aheadBehindRaw] = await Promise.all([
    read(["for-each-ref", "--format=%(refname:short)%1f%(upstream:short)", "refs/heads"]),
    read(["remote", "--verbose"]),
    // Unset exits 1, which `read` turns into "no value".
    read(["config", "--get", "remote.pushDefault"]),
    read(["for-each-ref", "--format=%(refname:short)", "refs/tags"]),
    read(["rev-list", "--left-right", "--count", "HEAD...@{upstream}"])
  ]);
  const aheadBehindMatch = aheadBehindRaw.trim().match(/^(\d+)\s+(\d+)$/);
  const aheadBehind = aheadBehindMatch
    ? { ahead: Number(aheadBehindMatch[1]), behind: Number(aheadBehindMatch[2]) }
    : null;
  const parsedRemotes = parseRemotes(remotes);
  const parsedDefault = defaultRemote.trim() || null;
  const tagRemote =
    (parsedDefault && parsedRemotes[parsedDefault] ? parsedDefault : null) ??
    (parsedRemotes["origin"] ? "origin" : Object.keys(parsedRemotes)[0] ?? null);
  let remoteTags: { [tag: string]: string } | undefined;
  if (tagRemote) {
    const rawRemoteTags = await read(["ls-remote", "--tags", "--refs", tagRemote]);
    if (rawRemoteTags !== "") {
      remoteTags = {};
      for (const line of rawRemoteTags.split(/\r?\n/)) {
        const idx = line.indexOf("refs/tags/");
        if (idx >= 0) {
          remoteTags[line.slice(idx + "refs/tags/".length).trim()] = tagRemote;
        }
      }
    }
  }
  return {
    upstreams: parseUpstreams(upstreams),
    remotes: parsedRemotes,
    defaultRemote: parsedDefault,
    tags: tags.split(/\r?\n/).filter((tag) => tag !== ""),
    ...(remoteTags ? { remoteTags } : {}),
    aheadBehind
  };
}
