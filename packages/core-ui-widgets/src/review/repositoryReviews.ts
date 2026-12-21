/**
 * The reviews of one repository as they are stored, with the branch heads that
 * tell which of them are outdated or finished.
 */
import type { Review } from "@an-dr/commits-core-protocol/review";
import { closeReview } from "@an-dr/commits-core-review/edit";
import { autoCloseReason, isOutdated, type BranchFacts } from "@an-dr/commits-core-review/state";
import * as client from "./reviewClient";

export class RepositoryReviews {
  public reviews: readonly Review[] = [];
  /** Reviews that cannot be read. */
  public unreadable: readonly { readonly id: string; readonly error: string }[] = [];
  private readOnly = new Set<string>();
  private heads: { [branch: string]: string } = {};
  private repo: string | null = null;

  /**
   * Reads the reviews of `repo` and closes those whose branch is merged or
   * gone. False when another repository was asked for meanwhile, so that there
   * is nothing to show.
   */
  public async load(repo: string | null): Promise<boolean> {
    if (repo !== this.repo) {
      this.repo = repo;
      this.clear();
    }
    if (repo === null) return true;
    try {
      const [parsed, heads] = await Promise.all([client.listReviews(repo), client.branchHeads(repo)]);
      if (repo !== this.repo) return false;
      this.heads = heads;
      this.reviews = parsed.flatMap((result) => (result.ok ? [result.review] : []));
      this.readOnly = new Set(parsed.flatMap((result) => (result.ok && result.readOnly ? [result.review.id] : [])));
      this.unreadable = parsed.flatMap((result) => (result.ok ? [] : [{ id: result.id, error: result.error }]));
      await this.closeFinished(repo, this.reviews);
    } catch {
      // A repository the host cannot read shows no reviews; the page reports the repository's own errors.
      if (repo === this.repo) this.clear();
    }
    return repo === this.repo;
  }

  public find(id: string): Review | undefined {
    return this.reviews.find((review) => review.id === id);
  }

  public headOf(branch: string): string | null {
    return this.heads[branch] ?? null;
  }

  public isReadOnly(review: Review): boolean {
    return this.readOnly.has(review.id);
  }

  public writableCount(): number {
    return this.reviews.filter((review) => !this.isReadOnly(review)).length;
  }

  /** Deletes every writable review in `repo` sequentially. */
  public async deleteAllWritable(repo: string): Promise<void> {
    const targets = this.reviews.filter((review) => !this.isReadOnly(review));
    for (const review of targets) {
      await client.deleteReview(repo, review.id);
    }
  }

  public isOutdated(review: Review): boolean {
    const { branch } = review.target;
    return isOutdated(review, branch === undefined ? undefined : { head: this.headOf(branch), mergedIntoBase: false });
  }

  private clear(): void {
    this.reviews = [];
    this.unreadable = [];
    this.readOnly = new Set();
    this.heads = {};
  }

  private async closeFinished(repo: string, reviews: readonly Review[]): Promise<void> {
    const ctx = { now: () => new Date(), author: "" };
    for (const review of reviews) {
      if (review.closed !== undefined || review.target.kind !== "branch" || this.isReadOnly(review)) continue;
      const reason = autoCloseReason(review, await this.branchFacts(repo, review));
      // Its branch heads belong to another repository by now.
      if (repo !== this.repo) return;
      if (reason === null) continue;
      const closed = closeReview(review, reason, ctx);
      await client.saveReview(repo, closed).catch(() => undefined);
      Object.assign(review, closed);
    }
  }

  private async branchFacts(repo: string, review: Review): Promise<BranchFacts | undefined> {
    const { branch, baseLabel: base, head: reviewed } = review.target;
    if (branch === undefined) return undefined;
    const head = this.headOf(branch);
    // Merged means the reviewed head is in the base branch; checked only once
    // the branch moved or vanished, which is when a merge can have happened.
    const mergedIntoBase =
      head !== reviewed && base !== undefined && this.headOf(base) !== null
        ? await client.isAncestor(repo, reviewed, base).catch(() => false)
        : false;
    return { head, mergedIntoBase };
  }
}
