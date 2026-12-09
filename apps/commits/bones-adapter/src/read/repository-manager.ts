import type { WorkspacePort } from "@an-dr/commits-core-protocol/host/port";

/** A repository known to the host-agnostic read backend. */
export interface ManagedRepository {
  readonly id: string;
  readonly path: string;
  readonly source: "host" | "external";
}

/**
 * Reconciles transient host paths with user-chosen external repositories.
 *
 * Nested paths are intentionally preserved: a Git worktree inside another
 * checkout is a distinct repository, not a duplicate workspace folder.
 */
export class RepositoryManager {
  private readonly external = new Map<string, ManagedRepository>();
  private readonly host = new Map<string, ManagedRepository>();

  constructor(private readonly workspace: Pick<WorkspacePort, "getRootPaths">) {}

  discover(): readonly ManagedRepository[] {
    const next = new Map<string, ManagedRepository>();
    for (const path of this.workspace.getRootPaths()) {
      const repository = toRepository(path, "host");
      if (repository !== null && !next.has(repository.id)) next.set(repository.id, repository);
    }
    this.host.clear();
    for (const [id, repository] of next) this.host.set(id, repository);
    return this.all();
  }

  addExternal(path: string): ManagedRepository | null {
    const repository = toRepository(path, "external");
    if (repository !== null) this.external.set(repository.id, repository);
    return repository;
  }

  /** Makes these paths the whole set of chosen repositories, dropping any
   *  chosen before: opening a folder shows that folder, not every folder
   *  opened so far. */
  replaceExternal(paths: readonly string[]): ManagedRepository[] {
    this.external.clear();
    const added: ManagedRepository[] = [];
    for (const path of paths) {
      const repository = this.addExternal(path);
      if (repository !== null) added.push(repository);
    }
    return added;
  }

  removeExternal(id: string): void { this.external.delete(id); }

  all(): readonly ManagedRepository[] {
    const repositories = new Map(this.host);
    // Explicitly chosen paths are still shown when a launcher also exposes it.
    for (const [id, repository] of this.external) repositories.set(id, repository);
    return [...repositories.values()].sort((left, right) => left.path.localeCompare(right.path));
  }
}

function toRepository(path: string, source: ManagedRepository["source"]): ManagedRepository | null {
  const trimmed = path.trim();
  if (trimmed.length === 0) return null;
  const normalized = trimmed.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normalized.length === 0) return null;
  return {
    id: normalized.toLocaleLowerCase("en-US"),
    path: normalized,
    source,
  };
}
