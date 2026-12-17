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
  return {
    upstreams: parseUpstreams(upstreams),
    remotes: parseRemotes(remotes),
    defaultRemote: defaultRemote.trim() || null,
    tags: tags.split(/\r?\n/).filter((tag) => tag !== ""),
    aheadBehind
  };
}
