import type {
  DateType,
  GitCommitNode,
  GitLogEntry,
  GitRefData,
  QueryResult
} from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";

const eolRegex = /\r\n|\r|\n/g;
const gitLogSeparator = "XX7Nal-YARtTpjCikii9nJxER19D6diSyk-AWkPb";

type LoadCommitsInput = {
  branchName: string;
  /** Every selected branch; `branchName` alone is the single-branch form. */
  branches?: readonly string[];
  maxCommits: number;
  showRemoteBranches: boolean;
  hard: boolean;
  dateType: DateType;
  showUncommittedChanges: boolean;
};

async function getRefs(git: SimpleGit, showRemoteBranches: boolean): Promise<GitRefData> {
  try {
    const args = ["show-ref"];
    if (!showRemoteBranches) {
      args.push("--heads", "--tags");
    }
    args.push("-d", "--head");
    const stdout = await git.raw(args);
    const refData: GitRefData = { head: null, refs: [] };
    const lines = stdout.split(eolRegex);
    for (let i = 0; i < lines.length - 1; i++) {
      const parts = lines[i].split(" ");
      if (parts.length < 2) {
        continue;
      }
      const hash = parts.shift()!;
      const ref = parts.join(" ");
      if (ref.startsWith("refs/heads/")) {
        refData.refs.push({ hash, name: ref.substring(11), type: "head" });
      } else if (ref.startsWith("refs/tags/")) {
        refData.refs.push({
          hash,
          name: ref.endsWith("^{}") ? ref.substring(10, ref.length - 3) : ref.substring(10),
          type: "tag"
        });
      } else if (ref.startsWith("refs/remotes/")) {
        refData.refs.push({ hash, name: ref.substring(13), type: "remote" });
      } else if (ref === "HEAD") {
        refData.head = hash;
      }
    }
    return refData;
  } catch {
    return { head: null, refs: [] };
  }
}

async function getLog(
  git: SimpleGit,
  branches: readonly string[],
  maxCommits: number,
  showRemoteBranches: boolean,
  dateType: DateType
): Promise<GitLogEntry[]> {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const format = "%x1e" + ["%H", "%P", "%an", "%ae", dateField, "%s"].join(gitLogSeparator);
  const args = ["log", `--max-count=${maxCommits}`, `--format=${format}`, "--numstat", "--date-order"];
  if (branches.length > 0) {
    // An option-like name is dropped so a branch can never extend the arguments.
    args.push(...branches.filter((branch) => !branch.startsWith("-")));
  } else {
    args.push("--branches", "--tags");
    if (showRemoteBranches) {
      args.push("--remotes");
    }
  }
  try {
    const stdout = await git.raw(args);
    const records = stdout.split("\x1e");
    const commits: GitLogEntry[] = [];
    for (const record of records) {
      if (record === "") continue;
      const lines = record.split(eolRegex);
      const header = lines[0]?.split(gitLogSeparator);
      if (!header || header.length !== 6) {
        continue;
      }
      let additions = 0;
      let deletions = 0;
      for (let j = 1; j < lines.length; j++) {
        const statLine = lines[j];
        if (!statLine) continue;
        const parts = statLine.split("\t");
        if (parts.length < 3) continue;
        const adds = parseInt(parts[0], 10);
        const dels = parseInt(parts[1], 10);
        if (!Number.isNaN(adds)) additions += adds;
        if (!Number.isNaN(dels)) deletions += dels;
      }
      commits.push({
        hash: header[0],
        parentHashes: header[1] === "" ? [] : header[1].split(" "),
        author: header[2],
        email: header[3],
        date: parseInt(header[4]),
        message: header[5],
        additions,
        deletions
      });
    }
    return commits;
  } catch {
    return [];
  }
}

async function getUnsavedChanges(git: SimpleGit) {
  try {
    const status = await git.status();
    if (status.files.length === 0) {
      return null;
    }
    return { branch: status.current ?? "HEAD", changes: status.files.length };
  } catch {
    return null;
  }
}

/** The branches to walk; none means every ref. */
function selectedBranches(input: LoadCommitsInput): string[] {
  return (input.branches ?? (input.branchName ? [input.branchName] : [])).filter(
    (branch) => branch !== ""
  );
}

export async function loadCommits(
  git: SimpleGit,
  input: LoadCommitsInput
): Promise<QueryResult<"loadCommits">> {
  const { maxCommits, showRemoteBranches, hard, dateType, showUncommittedChanges } =
    input;

  const [rawCommits, refData] = await Promise.all([
    getLog(git, selectedBranches(input), maxCommits + 1, showRemoteBranches, dateType),
    getRefs(git, showRemoteBranches)
  ]);

  let commits = rawCommits;
  const moreCommitsAvailable = commits.length === maxCommits + 1;
  if (moreCommitsAvailable) {
    commits = commits.slice(0, -1);
  }

  if (refData.head !== null) {
    for (let i = 0; i < commits.length; i++) {
      if (refData.head === commits[i].hash) {
        // Runs at most once: this branch only matches the HEAD commit, so
        // there is no sequence of awaits here to parallelise.
        // eslint-disable-next-line no-await-in-loop
        const unsaved = showUncommittedChanges ? await getUnsavedChanges(git) : null;
        if (unsaved !== null) {
          commits.unshift({
            hash: "*",
            parentHashes: [refData.head],
            author: "*",
            email: "",
            date: Math.round(new Date().getTime() / 1000),
            message: `Uncommitted Changes (${unsaved.changes})`
          });
        }
        break;
      }
    }
  }

  const commitNodes: GitCommitNode[] = [];
  const commitLookup: { [hash: string]: number } = {};
  for (let i = 0; i < commits.length; i++) {
    commitLookup[commits[i].hash] = i;
    commitNodes.push({
      hash: commits[i].hash,
      parentHashes: commits[i].parentHashes,
      author: commits[i].author,
      email: commits[i].email,
      date: commits[i].date,
      message: commits[i].message,
      refs: [],
      ...(commits[i].additions !== undefined ? { additions: commits[i].additions } : {}),
      ...(commits[i].deletions !== undefined ? { deletions: commits[i].deletions } : {})
    });
  }
  for (const ref of refData.refs) {
    if (typeof commitLookup[ref.hash] === "number") {
      commitNodes[commitLookup[ref.hash]].refs.push(ref);
    }
  }

  return { commits: commitNodes, head: refData.head, moreCommitsAvailable, hard };
}
