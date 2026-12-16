import type { GitCommitNode, QueryResult } from "@an-dr/commits-core-protocol/git";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";

/** Keeps the command line the host builds from the hashes short enough for every system. */
const COMMITS_PER_REQUEST = 100;

/**
 * Rows this close to the visible ones are counted too, so that a short scroll
 * finds them ready. Below, it is as far as a download reaches.
 */
const MARGIN = "50% 0px 100%";

/** Rows that pass by while the user scrolls on are not worth a request. */
const SETTLE_MS = 80;

/** Why a commit has no changed lines to show. */
export type MissingSize = "missing" | "downloading" | "failed";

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
  /** The commits each download that is out is for, by request. */
  private readonly downloads = new Map<number, readonly string[]>();
  /** The commits the last download did not bring. */
  private readonly failed = new Set<string>();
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
      rootMargin: MARGIN,
    });
    for (const row of Array.from(table.querySelectorAll<HTMLElement>(".commit"))) {
      if (!this.known.has(row.dataset.hash!)) this.observer.observe(row);
    }
  }

  /**
   * Takes an answer in, and asks for what came in sight meanwhile. Returns the
   * commits it was for, none when nobody waits for it any more.
   */
  public receive(
    { requestId, stats }: QueryResult<"commitStats">,
    commits: readonly GitCommitNode[]
  ): readonly string[] {
    const download = this.downloads.get(requestId);
    const asked = download ?? (this.pending?.requestId === requestId ? this.pending.hashes : []);
    if (download !== undefined) this.downloads.delete(requestId);
    else if (asked.length > 0) this.pending = null;
    for (const hash of asked) {
      // A download and a plain count can cross; what one of them found stays.
      const found = stats[hash] ?? this.known.get(hash) ?? null;
      this.known.set(hash, found);
      if (found !== null) this.failed.delete(hash);
      else if (download !== undefined) this.failed.add(hash);
    }
    this.fill(commits);
    this.request();
    return asked;
  }

  /** Why the commit has no size, or `null` when it has one or was not counted yet. */
  public missing(hash: string): MissingSize | null {
    if ((this.known.get(hash) ?? null) !== null) return null;
    if (this.downloading(hash)) return "downloading";
    if (this.failed.has(hash)) return "failed";
    return this.known.has(hash) ? "missing" : null;
  }

  /** The rows whose size a download brings: those in sight and one screen below. */
  public downloadRange(table: HTMLElement, scroller: HTMLElement): HTMLElement[] {
    const { top, height } = scroller.getBoundingClientRect();
    return Array.from(table.querySelectorAll<HTMLElement>(".commit"))
      .filter((row) => {
        const state = this.missing(row.dataset.hash!);
        if (state !== "missing" && state !== "failed") return false;
        const rect = row.getBoundingClientRect();
        // A filtered-out row has no height.
        return rect.height > 0 && rect.bottom > top && rect.top < top + 2 * height;
      })
      .slice(0, COMMITS_PER_REQUEST);
  }

  /** Asks the host to download the files of these commits and count them. */
  public download(hashes: readonly string[]) {
    const requestId = ++this.requests;
    this.downloads.set(requestId, hashes);
    sendMessage({ command: "commitStats", repo: this.repo, requestId, hashes, download: true });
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
    this.failed.delete(commit.hash);
    this.fill([commit]);
    return true;
  }

  /** Forgets the rows, and the requests that are out: their answers are for another repository. */
  public cancel() {
    this.stop();
    this.pending = null;
    this.downloads.clear();
  }

  private downloading(hash: string): boolean {
    return [...this.downloads.values()].some((hashes) => hashes.includes(hash));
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
