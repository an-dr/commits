import type { Review } from "@an-dr/commits-core-protocol/review";
import { showContextMenu } from "../contextMenu";
import { showConfirmationDialog } from "../dialog";
import { l10n } from "../strings";
import { escapeHtml } from "../utils/html";
import { toolbarIcons } from "../utils/icons";
import { addOutsideClickListener } from "../utils/outsideClick";
import type { ContextMenuElement } from "../webviewTypes";

import { byAttention, commentsHtml, unresolvedCount } from "./reviewSummary";

/** Room left between the menu and the window's edge, in px. */
const MARGIN = 8;

export interface ReviewStatusActions {
  /** How the menu names a review: `name` is markup, `details` is text. */
  describe(review: Review): { name: string; details: string };
  /** Whether this review is the one open now. */
  isOpen(review: Review): boolean;
  open(review: Review): void;
  /** Shows the full list, closed reviews included. */
  showAll(): void;
  /** Removes every writable review in the open repository (called after user confirmation). */
  removeAll(): void;
}

/**
 * The reviews part of the status pill. Amber with the number of unresolved
 * comments in open reviews, grey without a number when there are none, absent
 * in a repository without reviews. A click lists the open reviews; right-click
 * offers showing or removing all reviews.
 */
export class ReviewStatus {
  private reviews: Review[] = [];
  private removableCount = 0;
  private menu: { root: HTMLElement; anchor: HTMLElement; stop: () => void } | null = null;

  constructor(
    private readonly button: HTMLElement,
    private readonly actions: ReviewStatusActions
  ) {
    this.button.addEventListener("click", () => this.toggleMenu(this.button));
    this.button.addEventListener("contextmenu", (event) => this.onContextMenu(event));
  }

  /** Opens the menu under `anchor`, which can also be a button outside the pill, or closes it. */
  public toggleMenu(anchor: HTMLElement): void {
    if (this.menu === null) {
      this.openMenu(anchor);
    } else {
      this.closeMenu();
    }
  }

  /** `unreadable`: there are also reviews that cannot be read, which the full list names. */
  public render(reviews: readonly Review[], unreadable: boolean, writableCount = reviews.length): void {
    this.removableCount = writableCount;
    this.reviews = reviews.filter((review) => review.closed === undefined).sort(byAttention);
    this.button.hidden = reviews.length === 0 && !unreadable;
    const unresolved = this.reviews.reduce((sum, review) => sum + unresolvedCount(review), 0);
    this.button.dataset.urgency = unresolved > 0 ? "advisory" : "normal";
    this.button.innerHTML = toolbarIcons.review + (unresolved > 0 ? String(unresolved) : "");
    const label =
      unresolved > 0
        ? l10n.reviewsStatusOpen.replace("{0}", String(unresolved))
        : this.reviews.length > 0
          ? l10n.reviewsStatusCalm
          : l10n.reviewsNoneOpen;
    this.button.title = label;
    this.button.setAttribute("aria-label", label);
    if (this.button.hidden) {
      this.closeMenu();
    } else if (this.menu !== null) {
      this.fillMenu(this.menu.root);
    }
  }

  private onContextMenu(event: MouseEvent): void {
    if (document.getElementById("contextMenu") === null) {
      return;
    }
    this.closeMenu();
    const menuItems: ContextMenuElement[] = [
      { title: escapeHtml(l10n.reviewsShowAll), onClick: () => this.actions.showAll() }
    ];
    if (this.removableCount > 0) {
      const count = this.removableCount;
      menuItems.push({
        title: escapeHtml(l10n.reviewsRemoveAll),
        onClick: () =>
          showConfirmationDialog(
            l10n.reviewsRemoveAllConfirm.replace("{0}", String(count)),
            () => this.actions.removeAll(),
            null
          )
      });
    }
    showContextMenu(event, menuItems, this.button);
  }

  private openMenu(anchor: HTMLElement): void {
    const root = document.createElement("div");
    root.className = "reviewMenu";
    root.setAttribute("role", "menu");
    root.addEventListener("click", (event) => this.onMenuClick(event));
    root.addEventListener("keydown", (event) => this.onMenuKey(event));
    // On release, where the page unwinds the graph's own layers: the key that
    // closes the menu must not reach them.
    root.addEventListener("keyup", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        this.closeMenu();
        anchor.focus();
      }
    });
    const stopOutside = addOutsideClickListener(
      (target) => root.contains(target) || anchor.contains(target),
      (_event, inside) => {
        if (!inside) {
          this.closeMenu();
        }
      }
    );
    const close = () => this.closeMenu();
    window.addEventListener("resize", close);
    this.menu = {
      root,
      anchor,
      stop: () => {
        stopOutside();
        window.removeEventListener("resize", close);
      }
    };
    this.fillMenu(root);
    document.body.append(root);
    const box = anchor.getBoundingClientRect();
    const left = Math.min(box.left, window.innerWidth - root.offsetWidth - MARGIN);
    root.style.left = `${Math.max(MARGIN, left)}px`;
    root.style.top = `${box.bottom + 4}px`;
    anchor.setAttribute("aria-expanded", "true");
    items(root)[0]?.focus();
  }

  private closeMenu(): void {
    if (this.menu === null) {
      return;
    }
    this.menu.stop();
    this.menu.root.remove();
    this.menu.anchor.setAttribute("aria-expanded", "false");
    this.menu = null;
  }

  /** Fills the menu again after a change, at the same place and item. */
  private fillMenu(root: HTMLElement): void {
    const focused = items(root).indexOf(document.activeElement as HTMLElement);
    const scrolled = root.firstElementChild?.scrollTop ?? 0;
    const rows = this.reviews.map((review) => this.renderItem(review)).join("");
    root.innerHTML =
      `<div class="reviewMenuList">${rows || `<div class="reviewMenuEmpty">${escapeHtml(l10n.reviewsNoneOpen)}</div>`}</div>` +
      `<div class="reviewMenuFooter"><button type="button" role="menuitem">${escapeHtml(l10n.reviewsAll)}</button></div>`;
    root.firstElementChild!.scrollTop = scrolled;
    if (focused >= 0) {
      const all = items(root);
      all[Math.min(focused, all.length - 1)].focus();
    }
  }

  private renderItem(review: Review): string {
    const { name, details } = this.actions.describe(review);
    return (
      `<button type="button" role="menuitem"${this.actions.isOpen(review) ? ' aria-current="true"' : ""} data-review="${escapeHtml(review.id)}">${toolbarIcons.review}` +
      `<span class="reviewMenuMain"><span class="reviewMenuName">${name}</span>` +
      `<span class="reviewMenuDetails">${escapeHtml(details)}</span></span>${commentsHtml(review)}</button>`
    );
  }

  private onMenuClick(event: Event): void {
    const item = (event.target as Element).closest<HTMLElement>("[role=menuitem]");
    if (item === null) {
      return;
    }
    const anchor = this.menu?.anchor;
    this.closeMenu();
    // Where the window of all reviews returns the focus to.
    anchor?.focus();
    const review = this.reviews.find(({ id }) => id === item.dataset.review);
    if (review === undefined) {
      this.actions.showAll();
    } else {
      this.actions.open(review);
    }
  }

  private onMenuKey(event: KeyboardEvent): void {
    if (event.key === "Tab") {
      this.menu?.anchor.focus();
      this.closeMenu();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) {
      return;
    }
    // The graph moves its selection on the same keys.
    event.preventDefault();
    event.stopPropagation();
    const all = items(event.currentTarget as HTMLElement);
    const index = all.indexOf(document.activeElement as HTMLElement);
    all[(index + step + all.length) % all.length].focus();
  }
}

function items(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[role=menuitem]"));
}
