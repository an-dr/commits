import type { GitRepoSet } from "@an-dr/commits-core-protocol/types";
import type { SubmoduleState } from "@an-dr/commits-core-protocol/models";
import { l10n } from "./strings";

/** One row of the repository selector, as the Dropdown widget takes it. */
export interface RepoOption {
  name: string;
  value: string;
  depth: number;
  badge?: { text: string; kind: "warning" | "error" };
}

/**
 * The repository selector's rows: every repository by folder name, each
 * submodule indented under its parent and marked when it needs attention.
 *
 * Sorted so a submodule's path (a string-prefixed extension of its parent's)
 * always lands right after its parent and before any sibling, which is what
 * lets the dropdown render this as a tree by indentation alone, with no
 * separate hierarchy to keep in sync. A host that knows which of those nested
 * paths are really owned by their parent says so with `depth`; without it,
 * containment is the only thing to go on.
 */
export function repoDropdownOptions(repos: GitRepoSet): RepoOption[] {
  const normalize = (p: string) => p.replaceAll("\\", "/").replace(/\/+$/, "");
  const sortedPaths = Object.keys(repos).toSorted((a, b) => normalize(a).localeCompare(normalize(b)));
  const normalizedPaths = sortedPaths.map(normalize);
  return sortedPaths.map((path, index) => {
    const normPath = normalizedPaths[index];
    const repoComps = normPath.split("/");
    const stated = repos[path].depth;
    const depth =
      typeof stated === "number"
        ? stated
        : normalizedPaths.filter((other) => other !== normPath && normPath.startsWith(other + "/")).length;
    return {
      name: repoComps[repoComps.length - 1] || path,
      value: path,
      depth
    };
  });
}

/**
 * The marker a repo-selector row carries when it is a submodule that is not
 * checked out at the commit its parent records.
 *
 * An up-to-date submodule gets none: the selector's job is to make the ones
 * needing attention stand out, and marking every row marks nothing.
 */
export function submoduleBadge(state: SubmoduleState | undefined): RepoOption["badge"] {
  switch (state) {
    case "uninitialized":
      return { text: l10n.submodulesUninitialized, kind: "warning" };
    case "outOfDate":
      return { text: l10n.submodulesOutOfDate, kind: "warning" };
    case "conflicted":
      return { text: l10n.submodulesConflicted, kind: "error" };
    default:
      return undefined;
  }
}
