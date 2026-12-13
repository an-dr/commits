import type { WorkingTreeStatus } from "@an-dr/commits-core-protocol/git";

export interface HealthFacts {
  exists: boolean;
  isRepo: boolean;
  conflicted: number;
  operation: "merge" | "rebase" | "cherry-pick" | "revert" | "bisect" | null;
  ahead: number;
  behind: number;
  changes: number;
  detached: boolean;
  hasCommits: boolean;
  hasUpstream: boolean;
  hasRemote: boolean;
}

export const VERDICTS = [
  { id: "missing", label: "Missing", urgency: "warning" },
  { id: "not-a-repo", label: "Not a repository", urgency: "warning" },
  { id: "conflicted", label: "Conflicts", urgency: "warning" },
  { id: "in-progress", label: "In progress", urgency: "caution" },
  { id: "diverged", label: "Diverged", urgency: "caution" },
  { id: "behind", label: "Behind", urgency: "advisory" },
  { id: "dirty", label: "Uncommitted", urgency: "caution" },
  { id: "ahead", label: "Unpushed", urgency: "advisory" },
  { id: "detached", label: "Detached HEAD", urgency: "caution" },
  { id: "unpublished", label: "Unpublished", urgency: "advisory" },
  { id: "clean", label: "Clean", urgency: "normal" },
] as const;

export type Verdict = (typeof VERDICTS)[number];

export interface RepositoryHealth {
  repository: string;
  facts: HealthFacts;
  verdict: Verdict;
  branch: string | null;
  head: string | null;
  workingTree: WorkingTreeStatus;
}

export interface RepositorySource {
  readonly name: string;
  readonly repositories: readonly SourceRepository[];
}

export interface SourceRepository {
  readonly name: string;
  readonly path: string;
  readonly group?: string | null;
  readonly favorite?: boolean;
  readonly available: boolean;
}
