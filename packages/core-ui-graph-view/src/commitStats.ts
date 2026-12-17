import type { GitCommitNode, QueryResult } from "@an-dr/commits-core-protocol/git";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";

/** Keeps the command line the host builds from the hashes short enough for every system. */
const COMMITS_PER_REQUEST = 100;

/** Rows this close to the visible ones are counted too, so that a short scroll finds them ready. */
const MARGIN = "50%";

/** Rows that pass by while the user scrolls on are not worth a request. */
const SETTLE_MS = 80;

/**
 * Asks the host for the changed lines of the commits in sight, which take far
 * longer to count than the commits take to list. A commit never changes, so
 * each is asked for once.
 */
export class CommitStats {
  /** `null` when the host could not count them. */
  private readonly known = new Map<string, readonly [number, number] | null>();
  /** The rows in sight, by hash, with their place in the table. */
  private readonly inSight = new Map<string, number>();
  private repo = "";
  private observer: IntersectionObserver | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pending: { readonly requestId: number; readonly hashes: readonly string[] } | null = null;
  private requests = 0;

  /** Puts what is known into `commits`. */
  public fill(commits: readonly GitCommitNode[]) {
    for (const commit of commits) {
      const stats = this.known.get(commit.hash);
      if (stats !== undefined && stats !== null) {
        [commit.additions, commit.deletions] = stats;
      } else if (commit.additions !== undefined && commit.deletions !== undefined) {
        this.known.set(commit.hash, [commit.additions, commit.deletions]);
      }
    }
  }

  /** Follows which of the commit rows in `table`, which `scroller` scrolls, are in sight. */
  public watch(repo: string, table: HTMLElement, scroller: HTMLElement | null) {
    this.stop();
    this.repo = repo;
    this.observer = new IntersectionObserver((entries) => this.rowsMoved(entries), {
      root: scroller,
      rootMargin: `${MARGIN} 0px`,
    });
    for (const row of Array.from(table.querySelectorAll<HTMLElement>(".commit"))) {
      if (!this.known.has(row.dataset.hash!)) this.observer.observe(row);
    }
  }

  /** Takes an answer in, and asks for what came in sight meanwhile. Returns whether it was the expected one. */
  public receive(
    { requestId, stats }: QueryResult<"commitStats">,
    commits: readonly GitCommitNode[]
  ): boolean {
    if (this.pending?.requestId !== requestId) {
      return false;
    }
    const asked = this.pending.hashes;
    this.pending = null;
    for (const hash of asked) {
      this.known.set(hash, stats[hash] ?? null);
    }
    this.fill(commits);
    this.request();
    return true;
  }

  /**
   * Takes the changed lines of a commit the user opened, for which Git downloads
   * what a partial clone left out. Returns whether they were not known. A merge
   * shows none in the table, whatever its details say.
   */
  public learn(commit: GitCommitNode, { additions, deletions }: { additions: number; deletions: number }): boolean {
    if (commit.parentHashes.length > 1 || (this.known.get(commit.hash) ?? null) !== null) {
      return false;
    }
    this.known.set(commit.hash, [additions, deletions]);
    this.fill([commit]);
    return true;
  }

  /** Forgets the rows, and the request that is out: its answer is for another repository. */
  public cancel() {
    this.stop();
    this.pending = null;
  }

  private stop() {
    this.observer?.disconnect();
    this.observer = null;
    this.inSight.clear();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private rowsMoved(entries: readonly IntersectionObserverEntry[]) {
    for (const { target, isIntersecting } of entries) {
      const { hash, id } = (target as HTMLElement).dataset;
      if (isIntersecting) this.inSight.set(hash!, Number(id));
      else this.inSight.delete(hash!);
    }
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.request(), SETTLE_MS);
  }

  /** Asks for the rows in sight nothing is known about, unless an answer is still to come. */
  private request() {
    if (this.pending !== null) {
      return;
    }
    const hashes = [...this.inSight]
      .filter(([hash]) => !this.known.has(hash))
      .sort(([, a], [, b]) => a - b)
      .slice(0, COMMITS_PER_REQUEST)
      .map(([hash]) => hash);
    if (hashes.length > 0) {
      this.pending = { requestId: ++this.requests, hashes };
      sendMessage({ command: "commitStats", repo: this.repo, ...this.pending });
    }
  }
}
