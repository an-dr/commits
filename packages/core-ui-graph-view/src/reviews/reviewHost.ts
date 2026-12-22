/**
 * Where a review opens (ADR-027): over the graph, in the one window of the
 * desktop app and in the one Commits tab of the VS Code extension, with Back
 * returning to the graph.
 */
import type { Review } from "@an-dr/commits-core-protocol/review";
import * as client from "@an-dr/commits-core-ui-widgets/review/reviewClient";
import { ReviewView, type ReviewViewOptions } from "@an-dr/commits-core-ui-widgets/review/reviewView";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";

let inPage: { id: string; view: ReviewView; root: HTMLElement; onClosed: () => void; closeTimer: number | null } | null = null;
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
  /** Shows the menu of reviews under `anchor`, to go to another one. */
  onShowReviews: (anchor: HTMLElement) => void;
  /** False for a review not stored yet; see ReviewViewOptions.saved. */
  saved?: boolean;
  /** Adds the follow-up banner; see `followUp.ts`. */
  decorate?: Pick<ReviewViewOptions, "banner" | "bindBanner">;
}

/** Opens `review` over the graph, in place of any review already open. */
export async function openReview(repo: string, review: Review, readOnly: boolean, options: OpenReviewOptions): Promise<void> {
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
    onShowReviews: options.onShowReviews,
    onSaved: () => options.onChanged(),
    ...options.decorate
  });
  inPage = { id: review.id, view, root, onClosed: options.onChanged, closeTimer: null };
  sendMessage({ command: "viewOpen", view: "review", open: true });
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && (e.target as HTMLElement).tagName !== "TEXTAREA") closeInPageReview();
  });
}

/** True while the Review view covers the graph. */
export function isInPageReviewOpen(): boolean {
  return inPage !== null && inPage.closeTimer === null;
}

/** The review the Review view shows, or null. */
export function openReviewId(): string | null {
  return isInPageReviewOpen() ? inPage!.id : null;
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
    sendMessage({ command: "viewOpen", view: "review", open: false });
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
