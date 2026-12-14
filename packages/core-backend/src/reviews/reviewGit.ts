/**
 * The VS Code side of the review Git reads; the desktop host implements the
 * same contract in `GitGraphBackend::review_git`. Every revision is validated
 * before it reaches Git, so a value can never be read as an option or a range.
 */
import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";
import { commitComparison } from "../queries/commitComparison";

type Request =
  | { op: "tree"; hash: string }
  | { op: "range"; base: string; head: string }
  | { op: "resolve"; ref: string }
  | { op: "mergeBase"; a: string; b: string }
  | { op: "isAncestor"; ancestor: string; descendant: string }
  | { op: "heads" }
  | { op: "files"; base: string; head: string }
  | { op: "show"; hash: string; path: string }
  | { op: "author" };

const REF_LIKE = /^(?!-)(?!.*\.\.)[A-Za-z0-9/_.+-]{1,255}$/;

export async function reviewGit(git: SimpleGit, requestId: number, request: Request): Promise<QueryResult<"reviewGit">> {
  const answer = { requestId, op: request.op };
  const refs = Object.entries(request)
    .filter(([key]) => key !== "op" && key !== "path")
    .map(([, value]) => value);
  const pathOk = request.op !== "show" || isRepoPath(request.path);
  if (!pathOk || !refs.every((value) => typeof value === "string" && REF_LIKE.test(value))) {
    return { ...answer, error: "Invalid revision." };
  }
  try {
    switch (request.op) {
      case "tree": {
        const out = await git.raw(["ls-tree", "-r", "--name-only", "-z", request.hash]);
        return { ...answer, paths: out.split("\0").filter((p) => p !== ""), error: null };
      }
      case "range": {
        const out = await git.raw(["rev-list", "--max-count=5000", `${request.base}..${request.head}`]);
        return { ...answer, hashes: out.split(/\r?\n/).filter((h) => h !== ""), error: null };
      }
      case "resolve":
        return { ...answer, hash: await optionalHash(git, ["rev-parse", "--verify", "--quiet", `${request.ref}^{commit}`]), error: null };
      case "mergeBase":
        return { ...answer, hash: await optionalHash(git, ["merge-base", request.a, request.b]), error: null };
      case "isAncestor": {
        // simple-git does not reject an exit code of 1 without stderr, which is
        // how --is-ancestor says no; the merge base equals the ancestor instead.
        const [ancestor, mergeBase] = await Promise.all([
          optionalHash(git, ["rev-parse", "--verify", "--quiet", `${request.ancestor}^{commit}`]),
          optionalHash(git, ["merge-base", request.ancestor, request.descendant])
        ]);
        return { ...answer, result: ancestor !== null && ancestor === mergeBase, error: null };
      }
      case "files": {
        const comparison = await commitComparison(git, { fromHash: request.base, toHash: request.head });
        return comparison.error === null
          ? { ...answer, fileChanges: comparison.fileChanges, error: null }
          : { ...answer, error: comparison.error };
      }
      case "show": {
        // A missing file is not an error here: it is how a file added or
        // deleted by the review reads on the side where it does not exist.
        const content = await git.raw(["show", `${request.hash}:${request.path}`]).then(
          (text) => (text.includes("\0") ? null : text),
          () => null
        );
        return { ...answer, content, error: null };
      }
      case "author": {
        const name = await git.raw(["config", "user.name"]).then((out) => out.trim(), () => "");
        return { ...answer, name, error: null };
      }
      case "heads": {
        const out = await git.raw(["for-each-ref", "--format=%(objectname) %(refname:short)", "refs/heads"]);
        const heads: { [branch: string]: string } = {};
        for (const line of out.split(/\r?\n/)) {
          const space = line.indexOf(" ");
          if (space > 0) heads[line.slice(space + 1)] = line.slice(0, space);
        }
        return { ...answer, heads, error: null };
      }
    }
  } catch (error) {
    return { ...answer, error: error instanceof Error ? error.message.split("\n")[0] : String(error) };
  }
}

async function optionalHash(git: SimpleGit, args: string[]): Promise<string | null> {
  try {
    const hash = (await git.raw(args)).trim();
    return hash === "" ? null : hash;
  } catch {
    return null;
  }
}

/** A repository-relative path: no absolute path, no `..` segment, no newline or colon. */
function isRepoPath(value: string): boolean {
  return (
    value !== "" &&
    !value.startsWith("/") &&
    !/[\n:]/.test(value) &&
    value.split(/[\\/]/).every((segment) => segment !== "..")
  );
}
