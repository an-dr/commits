/**
 * The window with all reviews of the open repository, over whatever is open:
 * the graph or a review. Closing it returns there.
 */
import { age } from "@an-dr/commits-core-protocol/age";
import type { Review } from "@an-dr/commits-core-protocol/review";
import {
  byAttention,
  closeReasonText,
  commentsHtml,
  kindText,
  targetHtml
} from "@an-dr/commits-core-ui-widgets/review/reviewSummary";
import { verdictText } from "@an-dr/commits-core-ui-widgets/review/reviewView";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { escapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";
import { toolbarIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";

/** What the list shows. */
export interface ReviewListContent {
  readonly reviews: readonly Review[];
  readonly unreadable: readonly { readonly id: string; readonly error: string }[];
  isOutdated(review: Review): boolean;
  isReadOnly(review: Review): boolean;
}

export interface ReviewListActions {
  open(review: Review): void;
  close(review: Review): void;
  reopen(review: Review): void;
  delete(review: Review): void;
}

export class ReviewList {
  private shown: { dialog: HTMLDialogElement; returnTo: Element | null } | null = null;

  constructor(
    private readonly content: () => ReviewListContent,
    private readonly actions: ReviewListActions
  ) {}

  public show(): void {
    if (this.shown !== null) {
      return;
    }
    const dialog = document.createElement("dialog");
    dialog.className = "reviewList";
    dialog.tabIndex = -1;
    dialog.setAttribute("aria-label", l10n.reviewsTitle);
    dialog.innerHTML =
      `<header><h1>${escapeHtml(l10n.reviewsTitle)}</h1>` +
      `<button type="button" class="reviewListClose" data-list="dismiss" aria-label="${escapeHtml(l10n.reviewClose)}">×</button></header>` +
      '<div class="reviewListBody"></div>';
    dialog.addEventListener("click", (event) => this.onClick(event));
    dialog.addEventListener("mousedown", (event) => {
      // Safari takes the focus off a pressed button, which would take the question back.
      if ((event.target as HTMLElement).closest("[data-armed]") !== null) {
        event.preventDefault();
      }
    });
    dialog.addEventListener("focusout", (event) => disarm(event.target as HTMLElement));
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        // Closed on release instead, below.
        event.preventDefault();
      }
    });
    // On release, where the page unwinds the graph's own layers: the key that
    // closes the window must not reach them.
    dialog.addEventListener("keyup", (event) => {
      if (event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      if (!disarm(event.target as HTMLElement)) {
        this.close();
      }
    });
    this.shown = { dialog, returnTo: document.activeElement };
    document.body.append(dialog);
    this.render();
    dialog.showModal();
    dialog.focus();
    sendMessage({ command: "viewOpen", view: "reviews", open: true });
  }

  /** `immediate` skips the way out, for when another view takes the place. */
  public close(immediate = false): void {
    if (this.shown === null) {
      return;
    }
    const { dialog, returnTo } = this.shown;
    this.shown = null;
    sendMessage({ command: "viewOpen", view: "reviews", open: false });
    const remove = () => {
      dialog.close();
      dialog.remove();
      if (!immediate && returnTo instanceof HTMLElement) {
        returnTo.focus();
      }
    };
    if (immediate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      remove();
      return;
    }
    dialog.classList.add("closing");
    window.setTimeout(remove, 130);
  }

  /** Draws the reviews again where the reader is, if the list is open. */
  public render(): void {
    if (this.shown === null) {
      return;
    }
    const { dialog } = this.shown;
    const body = dialog.querySelector(".reviewListBody")!;
    const content = this.content();
    const open = content.reviews.filter((review) => review.closed === undefined).sort(byAttention);
    const closed = content.reviews
      .filter((review) => review.closed !== undefined)
      .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    const rows = (reviews: Review[]) => reviews.map((review) => row(review, content)).join("");
    const unreadable = content.unreadable
      .map(
        ({ id, error }) =>
          `<li class="reviewRow"><div class="reviewRowMain"><code>${escapeHtml(id)}</code><div class="reviewRowDetails">${escapeHtml(error)}</div></div></li>`
      )
      .join("");
    const cards =
      card(l10n.reviewFilterOpen, open.length, rows(open)) +
      card(l10n.reviewFilterClosed, closed.length, rows(closed)) +
      card(l10n.reviewUnreadable, content.unreadable.length, unreadable);

    const scrolled = body.scrollTop;
    const hadFocus = body.contains(document.activeElement);
    body.innerHTML =
      (cards || `<p class="reviewEmpty">${escapeHtml(l10n.reviewListEmpty)}</p>`) +
      `<p class="reviewDim reviewListNote">${escapeHtml(l10n.reviewStorageNote)}</p>`;
    body.scrollTop = scrolled;
    if (hadFocus) {
      dialog.focus();
    }
  }

  private onClick(event: MouseEvent): void {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>("[data-list]");
    const action = button?.dataset.list;
    // A click on the window itself, not its content, is one on the backdrop.
    if (action === "dismiss" || target === this.shown?.dialog) {
      this.close();
      return;
    }
    const id = target.closest<HTMLElement>("[data-review]")?.dataset.review;
    const review = this.content().reviews.find((candidate) => candidate.id === id);
    if (review === undefined) {
      return;
    }
    if (action === "delete") {
      if (button!.dataset.armed === undefined) {
        arm(button!);
      } else {
        this.actions.delete(review);
      }
    } else if (action === "close" || action === "reopen") {
      this.actions[action](review);
    } else {
      this.actions.open(review);
    }
  }
}

/** Turns the delete button into its own question, until it loses the focus. */
function arm(button: HTMLElement): void {
  button.dataset.armed = "";
  button.textContent = l10n.reviewDeleteConfirm;
  label(button, l10n.reviewDeleteConfirmHint);
  // Not every web view focuses a button on a click, and losing the focus is what takes this back.
  button.focus();
}

/** Takes an armed delete button back to its icon, and answers whether it was one. */
function disarm(button: HTMLElement): boolean {
  if (button.dataset.armed === undefined) {
    return false;
  }
  delete button.dataset.armed;
  button.innerHTML = toolbarIcons.trash;
  label(button, l10n.reviewDelete);
  return true;
}

function label(button: HTMLElement, text: string): void {
  button.title = text;
  button.setAttribute("aria-label", text);
}

/** A card with its number of rows, or nothing without any. */
function card(title: string, count: number, rows: string): string {
  return count === 0
    ? ""
    : `<section class="progressCard"><h2>${escapeHtml(title)}<span class="progressCounter">${count}</span></h2>` +
        `<ul class="progressList reviewRows">${rows}</ul></section>`;
}

function row(review: Review, content: ReviewListContent): string {
  const tag = (text: string, className = "") =>
    `<span class="reviewTag${className}">${escapeHtml(text)}</span>`;
  const details = [
    `<span>${escapeHtml(kindText(review))}</span>`,
    review.closed === undefined
      ? `<span class="reviewChip ${review.verdict}">${escapeHtml(verdictText(review.verdict))}</span>`
      : `<span>${escapeHtml(closeReasonText(review.closed.reason))}</span>`,
    content.isOutdated(review) ? tag(l10n.reviewOutdated, " warn") : "",
    review.previousReviewId === undefined ? "" : tag(l10n.reviewFollowUpTag),
    content.isReadOnly(review) ? tag(l10n.reviewReadOnlyShort) : "",
    review.reviewedFiles.length === 0
      ? ""
      : `<span>${review.reviewedFiles.length} ${escapeHtml(l10n.reviewFilesReviewed)}</span>`
  ].join("");
  const updated = new Date(review.updatedAt);
  const toggle =
    review.closed === undefined
      ? `<button class="reviewButton" data-list="close">${escapeHtml(l10n.reviewClose)}</button>`
      : `<button class="reviewButton" data-list="reopen">${escapeHtml(l10n.reviewReopen)}</button>`;
  const remove = escapeHtml(l10n.reviewDelete);
  return (
    `<li class="reviewRow" data-review="${escapeHtml(review.id)}">${toolbarIcons.review}` +
    `<div class="reviewRowMain"><button class="reviewRowName">${targetHtml(review)}</button><div class="reviewRowDetails">${details}</div></div>` +
    commentsHtml(review) +
    `<span class="reviewRowUpdated" title="${escapeHtml(updated.toLocaleString(viewState.locale))}">${escapeHtml(age(review.updatedAt, new Date(), l10n))}</span>` +
    `<span class="reviewRowActions">${toggle}<button class="reviewButton" data-list="delete" title="${remove}" aria-label="${remove}">${toolbarIcons.trash}</button></span>` +
    "</li>"
  );
}
