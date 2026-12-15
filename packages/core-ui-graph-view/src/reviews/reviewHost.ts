/**
 * Where a review opens (ADR-019). The desktop app shows the Review view over
 * the graph in its one window, with Back returning to the graph. The VS Code
 * extension opens each review in its own editor tab, whose page shows only
 * that review.
 */
import type { Review } from "@an-dr/commits-core-protocol/review";
import * as client from "@an-dr/commits-core-ui-widgets/review/reviewClient";
import { ReviewView, type ReviewViewOptions } from "@an-dr/commits-core-ui-widgets/review/reviewView";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

let inPage: { view: ReviewView; root: HTMLElement; onClosed: () => void; closeTimer: number | null } | null = null;
let authorCache: { repo: string; name: Promise<string> } | null = null;

/** Git `user.name` of `repo`, asked once per repository. */
export function authorOf(repo: string): Promise<string> {
  if (authorCache === null || authorCache.repo !== repo) {
    authorCache = { repo, name: client.authorName(repo).catch(() => "") };
  }
  return authorCache.name;
}

export interface OpenReviewOptions {
  /** Called after each saved change and when the view closes, so the graph refreshes its marks. */
  onChanged: () => void;
  /** False for a review not stored yet; see ReviewViewOptions.saved. */
  saved?: boolean;
  /** Adds the follow-up banner; see `followUp.ts`. */
  decorate?: Pick<ReviewViewOptions, "banner" | "bindBanner">;
}

/** Opens `review` where this host shows reviews. */
export async function openReview(repo: string, review: Review, readOnly: boolean, options: OpenReviewOptions): Promise<void> {
  if (viewState.reviewHost === "tab") {
    sendMessage({
      command: "openReviewTab",
      repo,
      reviewId: review.id,
      // The tab reads the store, which has no unsaved review: it gets this copy.
      ...(options.saved === false ? { draft: JSON.stringify(review) } : {})
    });
    return;
  }
  closeInPageReview(true);
  const root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("reviewOpen");
  const author = await authorOf(repo);
  const view = new ReviewView(root, review, readOnly, {
    repo,
    author,
    saved: options.saved,
    onBack: () => closeInPageReview(),
    onSaved: () => options.onChanged(),
    ...options.decorate
  });
  inPage = { view, root, onClosed: options.onChanged, closeTimer: null };
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (e.target as HTMLElement).tagName !== "TEXTAREA") closeInPageReview();
  });
}

/** True while the desktop Review view covers the graph. */
export function isInPageReviewOpen(): boolean {
  return inPage !== null && inPage.closeTimer === null;
}

export function closeInPageReview(immediate = false): void {
  if (inPage === null) return;
  const current = inPage;
  const finish = () => {
    if (current.closeTimer !== null) {
      window.clearTimeout(current.closeTimer);
      current.closeTimer = null;
    }
    if (inPage === current) {
      inPage = null;
    }
    current.view.dispose();
    current.root.remove();
    document.body.classList.remove("reviewOpen");
    current.onClosed();
  };
  const reducedMotion =
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (immediate || reducedMotion) {
    finish();
    return;
  }
  if (current.closeTimer !== null) return;
  current.root.classList.add("closing");
  current.closeTimer = window.setTimeout(finish, 140);
}

/**
 * Starts a page that shows one review instead of the graph: the VS Code
 * review tab. The review is read from the store, so the tab always shows what
 * was saved last.
 */
export async function startReviewSurface(surface: { repo: string; reviewId: string; draft?: string }, decorate?: OpenReviewOptions["decorate"]): Promise<void> {
  const root = document.createElement("div");
  document.body.appendChild(root);
  document.body.classList.add("reviewOpen", "reviewSurface");
  root.className = "reviewView";
  root.innerHTML = `<div class="reviewEmpty">${l10n.loading}</div>`;
  try {
    const [parsed, author] = await Promise.all([client.listReviews(surface.repo), authorOf(surface.repo)]);
    const found = parsed.find((result) => (result.ok ? result.review.id : result.id) === surface.reviewId);
    if (found === undefined && surface.draft !== undefined) {
      root.className = "";
      new ReviewView(root, JSON.parse(surface.draft) as Review, false, { repo: surface.repo, author, saved: false, ...decorate });
      return;
    }
    if (found === undefined || !found.ok) {
      root.innerHTML = `<div class="reviewEmpty">${l10n.reviewUnableToLoad}</div>`;
      return;
    }
    root.className = "";
    new ReviewView(root, found.review, found.readOnly, { repo: surface.repo, author, ...decorate });
  } catch (error) {
    root.innerHTML = `<div class="reviewEmpty">${l10n.reviewUnableToLoad}: ${String(error)}</div>`;
  }
}
