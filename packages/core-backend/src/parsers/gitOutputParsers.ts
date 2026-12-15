import type { GitWorkingTreeChange, SubmoduleState, SubmoduleView } from "@an-dr/commits-core-protocol/models";

/**
 * Parsers for the Git output every host reads the same way.
 *
 * They take Git's text and return the protocol's shapes, and run no Git
 * themselves, so a host that spawns Git through simple-git and one that runs it
 * through a native bridge share one reading of the output.
 */

function nonEmptyLines(value: string): string[] {
  return value.split(/\r\n|\r|\n/).filter((line) => line.length > 0);
}

export type ChangeCounts = { additions: number | null; deletions: number | null };

const NO_COUNTS: ChangeCounts = { additions: null, deletions: null };

/**
 * Line counts of a `--numstat -z` listing, keyed by path.
 *
 * A record is one NUL-terminated field, except for a rename, which leaves the
 * path empty and follows with the old and the new path as their own fields.
 */
export function parseNumStatCounts(output: string): Map<string, ChangeCounts> {
  const fields = output.split("\0");
  const counts = new Map<string, ChangeCounts>();
  for (let index = 0; index < fields.length && fields[index] !== ""; ) {
    const parts = fields[index].split("\t");
    if (parts.length !== 3) break;
    const renamed = parts[2] === "";
    const path = renamed ? fields[index + 2] : parts[2];
    if (path !== undefined) {
      counts.set(path, {
        additions: parts[0] === "-" ? null : Number.parseInt(parts[0], 10),
        deletions: parts[1] === "-" ? null : Number.parseInt(parts[1], 10),
      });
    }
    index += renamed ? 3 : 1;
  }
  return counts;
}

/**
 * Splits a `status --porcelain=v2 -z` listing into the panel's entries.
 *
 * Ordinary and renamed entries carry an index status and a working-tree status,
 * and each one that is not "." becomes its own row; an untracked file has no
 * index side at all. A staged rename edited since is the exception: its second
 * row would read as a different file, so both sides share one.
 */
export function parseWorkingTreeChanges(
  status: string,
  staged: Map<string, ChangeCounts>,
  unstaged: Map<string, ChangeCounts>,
): GitWorkingTreeChange[] {
  const entries = status.split("\0");
  const changes: GitWorkingTreeChange[] = [];
  for (let index = 0; index < entries.length && entries[index] !== ""; index++) {
    const entry = entries[index];
    if (entry.startsWith("? ")) {
      changes.push({
        path: entry.slice(2),
        status: "U",
        staged: false,
        ...(unstaged.get(entry.slice(2)) ?? NO_COUNTS),
        submodule: null,
      });
      continue;
    }
    if (entry.startsWith("u ")) {
      // Unstaged, so the file list shows it where its markers can be edited.
      const path = entry.split(" ").slice(10).join(" ");
      if (path) changes.push({ path, status: "C", staged: false, ...(unstaged.get(path) ?? NO_COUNTS), submodule: null });
      continue;
    }
    if (entry[0] !== "1" && entry[0] !== "2") continue;
    const renamed = entry[0] === "2";
    const fields = entry.split(" ");
    const pathIndex = renamed ? 9 : 8;
    if (fields.length <= pathIndex) continue;
    // A path may hold spaces, so everything from its field onwards is the path.
    const path = fields.slice(pathIndex).join(" ");
    const oldPath = renamed ? entries[++index] : undefined;
    const indexStatus = fields[1][0];
    const workTreeStatus = fields[1][1];
    if (indexStatus === "R" && workTreeStatus === "M") {
      changes.push({
        path,
        oldPath,
        status: "R",
        staged: true,
        editedSinceStaged: true,
        ...addCounts(staged.get(path) ?? NO_COUNTS, unstaged.get(path) ?? NO_COUNTS),
        submodule: null,
      });
      continue;
    }
    if (indexStatus !== ".") {
      changes.push({
        path,
        oldPath,
        status: workingTreeStatus(indexStatus),
        staged: true,
        ...(staged.get(path) ?? NO_COUNTS),
        submodule: null,
      });
    }
    if (workTreeStatus !== ".") {
      changes.push({
        path,
        ...(workTreeStatus === "R" ? { oldPath } : {}),
        status: workingTreeStatus(workTreeStatus),
        staged: false,
        ...(unstaged.get(path) ?? NO_COUNTS),
        submodule: null,
      });
    }
  }
  return changes;
}

function addCounts(a: ChangeCounts, b: ChangeCounts): ChangeCounts {
  const add = (x: number | null, y: number | null) => (x === null || y === null ? null : x + y);
  return { additions: add(a.additions, b.additions), deletions: add(a.deletions, b.deletions) };
}

/**
 * Joins renames that are not staged. Git lists one as a deletion and an
 * untracked file; `renames` is a `diff --numstat -z` listing that pairs them,
 * and each pair becomes one unstaged `R` row in the untracked file's place.
 */
export function joinUnstagedRenames(changes: GitWorkingTreeChange[], renames: string): GitWorkingTreeChange[] {
  const counts = parseNumStatCounts(renames);
  const oldPaths = parseNumStatRenames(renames);
  const deleted = new Set(changes.filter((c) => !c.staged && c.status === "D").map((c) => c.path));
  const joined = new Map<string, string>();
  for (const change of changes) {
    const oldPath = oldPaths.get(change.path);
    if (change.status === "U" && oldPath !== undefined && deleted.has(oldPath)) joined.set(change.path, oldPath);
  }
  const gone = new Set(joined.values());
  return changes
    .filter((c) => c.staged || c.status !== "D" || !gone.has(c.path))
    .map((c) => {
      const oldPath = c.status === "U" ? joined.get(c.path) : undefined;
      return oldPath === undefined ? c : { ...c, ...(counts.get(c.path) ?? NO_COUNTS), oldPath, status: "R" };
    });
}

/** The old path of each rename in a `diff --numstat -z` listing, by new path. */
function parseNumStatRenames(output: string): Map<string, string> {
  const fields = output.split("\0");
  const renames = new Map<string, string>();
  for (let index = 0; index < fields.length && fields[index] !== ""; ) {
    const renamed = fields[index].split("\t")[2] === "";
    if (renamed && fields[index + 2] !== undefined) renames.set(fields[index + 2], fields[index + 1]);
    index += renamed ? 3 : 1;
  }
  return renames;
}

function workingTreeStatus(letter: string): GitWorkingTreeChange["status"] {
  return letter === "A" || letter === "D" ? letter : letter === "R" || letter === "C" ? "R" : "M";
}

/** Upstream of each local branch that has one, keyed by branch name. */
export function parseUpstreams(output: string): Record<string, string> {
  const upstreams: Record<string, string> = {};
  for (const line of nonEmptyLines(output)) {
    const [branch, upstream] = line.split("\u001f");
    if (branch !== undefined && upstream !== undefined && upstream !== "") {
      upstreams[branch] = upstream;
    }
  }
  return upstreams;
}

/**
 * Fetch URL of each remote, keyed by remote name. `remote --verbose` prints one
 * line per direction, and the fetch URL is the one the panel reports.
 */
export function parseRemotes(output: string): Record<string, string> {
  const remotes: Record<string, string> = {};
  for (const line of nonEmptyLines(output)) {
    const match = /^(\S+)\s+(\S.*?)\s+\((fetch|push)\)$/.exec(line);
    if (match !== null && (match[3] === "fetch" || remotes[match[1]] === undefined)) {
      remotes[match[1]] = match[2];
    }
  }
  return remotes;
}

/** Matches one `git submodule status [--recursive]` line: the status char, the
 *  commit hash, and everything after it -- the path, plus an optional
 *  `(describe)` suffix that is stripped separately, because a path may itself
 *  contain spaces and only the parenthesised tail is unambiguous. */
const SUBMODULE_STATUS_LINE = /^([ +U-])[0-9a-f]{4,64} (.+)$/;

/** The `(heads/main)` or `(v1.2.0-3-gabc1234)` tail `git submodule status` adds. */
const DESCRIBE_SUFFIX = /\s+\([^()]*\)$/;

/**
 * Reads the leading status character Git puts in front of the hash.
 *
 * Git documents four: a space for a submodule whose checkout matches the
 * commit the parent records, `-` for one that has never been initialized,
 * `+` for one checked out at a different commit than the parent records, and
 * `U` for one with unmerged conflicts. Anything else is read as up to date --
 * an unknown marker is not a reason to tell the user their tree is broken.
 */
function stateFor(marker: string): SubmoduleState {
  switch (marker) {
    case "-":
      return "uninitialized";
    case "+":
      return "outOfDate";
    case "U":
      return "conflicted";
    default:
      return "upToDate";
  }
}

/**
 * Parses `git submodule status --recursive` output into one entry per
 * submodule, with the path relative to the repository root.
 *
 * `--recursive` walks into each initialized submodule's own `.gitmodules`, so
 * the result includes submodules of submodules with their full path from the
 * root (e.g. `vendor/bones/vendor/pubsub-bus`). An uninitialized submodule has
 * no checkout to walk into, so its own nested submodules stay unreported until
 * it is initialized -- which is why the whole status is reread after an update
 * rather than patched in place.
 */
export function parseSubmoduleEntries(stdout: string): SubmoduleView[] {
  const entries: SubmoduleView[] = [];
  for (const line of stdout.split("\n")) {
    const match = SUBMODULE_STATUS_LINE.exec(line.replace(/\r$/, ""));
    if (match === null) continue;
    // Uninitialized and conflicted entries have no describe suffix.
    const path = match[1] === "-" || match[1] === "U"
      ? match[2]
      : match[2].replace(DESCRIBE_SUFFIX, "");
    if (path === "") continue;
    entries.push({ path, state: stateFor(match[1]) });
  }
  return entries;
}

/** The effective commit identity and the config level each part came from. */
export interface AuthorIdentity {
  name: string;
  email: string;
  nameScope: string | null;
  emailScope: string | null;
}

/**
 * Reads `git config --show-scope --get-regexp ^user\.(name|email)$`. Git
 * lists levels from system to local, so the last value of a key is the one a
 * commit uses.
 */
export function parseAuthorIdentity(stdout: string): AuthorIdentity {
  const identity: AuthorIdentity = { name: "", email: "", nameScope: null, emailScope: null };
  for (const raw of stdout.split("\n")) {
    const match = /^(\w+)\t(user\.(?:name|email)) ?(.*)$/i.exec(raw.replace(/\r$/, ""));
    if (match === null) continue;
    if (match[2].toLowerCase() === "user.name") {
      identity.name = match[3];
      identity.nameScope = match[1];
    } else {
      identity.email = match[3];
      identity.emailScope = match[1];
    }
  }
  return identity;
}

/** The `git config` calls that write an identity at one level. */
export function authorIdentityArgs(name: string, email: string, scope: "local" | "global"): string[][] {
  return [
    ["config", `--${scope}`, "user.name", name],
    ["config", `--${scope}`, "user.email", email]
  ];
}
