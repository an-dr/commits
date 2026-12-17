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
): Promise<{ commits: GitLogEntry[]; error?: string }> {
  const dateField = dateType === "Author Date" ? "%at" : "%ct";
  const format = "%x1e" + ["%H", "%P", "%an", "%ae", dateField, "%s"].join(gitLogSeparator);
  const args = ["log", `--max-count=${maxCommits}`, `--format=${format}`, "--date-order"];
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
      const header = record.split(eolRegex)[0].split(gitLogSeparator);
      if (header.length !== 6) {
        continue;
      }
      commits.push({
        hash: header[0],
        parentHashes: header[1] === "" ? [] : header[1].split(" "),
        author: header[2],
        email: header[3],
        date: parseInt(header[4]),
        message: header[5]
      });
    }
    return { commits };
  } catch (error) {
    return { commits: [], error: error instanceof Error ? error.message.trim() : String(error) };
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

  const [log, refData] = await Promise.all([
    getLog(git, selectedBranches(input), maxCommits + 1, showRemoteBranches, dateType),
    getRefs(git, showRemoteBranches)
  ]);

  // A repository without a commit has no branch to list, which is no failure.
  if (log.error !== undefined && refData.refs.length > 0) {
    return { commits: [], head: refData.head, moreCommitsAvailable: false, hard, error: log.error };
  }
  let commits = log.commits;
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
      refs: []
    });
  }
  for (const ref of refData.refs) {
    if (typeof commitLookup[ref.hash] === "number") {
      commitNodes[commitLookup[ref.hash]].refs.push(ref);
    }
  }

  return { commits: commitNodes, head: refData.head, moreCommitsAvailable, hard };
}
