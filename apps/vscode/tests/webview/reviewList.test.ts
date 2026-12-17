import type { Review } from "@an-dr/commits-core-protocol/review";
import { ReviewList } from "@an-dr/commits-core-ui-graph-view/reviews/reviewList";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { viewStateFixture } from "./fixtures";

const sent = vi.hoisted(() => [] as object[]);
vi.mock("@an-dr/commits-core-ui-widgets/utils/host", async (original) => ({
  ...(await original<object>()),
  sendMessage: (message: object) => sent.push(message)
}));

function review(id: string, open: number, closed = false): Review {
  return {
    schemaVersion: 1,
    id,
    target: { kind: "branch", base: "a", head: "b", branch: `<b>${id}`, baseLabel: "main" },
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: `2026-12-01T00:00:0${id}Z`,
    verdict: "inProgress",
    closed: closed ? { at: "2026-12-02T00:00:00Z", reason: "branchMerged" } : undefined,
    reviewedFiles: [],
    threads: Array.from({ length: open }, () => ({ status: "open" }))
  } as unknown as Review;
}

const view = () => document.querySelector<HTMLElement>(".reviewList");
const ids = (card: Element) =>
  Array.from(card.querySelectorAll<HTMLElement>("[data-review]")).map((row) => row.dataset.review);

describe("the window with all reviews", () => {
  const actions = { open: vi.fn(), close: vi.fn(), reopen: vi.fn(), delete: vi.fn() };
  let reviews: Review[];
  let list: ReviewList;

  beforeEach(() => {
    vi.clearAllMocks();
    sent.length = 0;
    document.body.innerHTML = '<button id="from"></button>';
    vi.stubGlobal("viewState", viewStateFixture());
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    setLocalizedStrings(createLocalizedStrings((text) => text));
    // The test page has no modal dialogs.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    reviews = [review("1", 0), review("2", 0, true), review("3", 2), review("4", 0)];
    list = new ReviewList(
      () => ({
        reviews,
        unreadable: [{ id: "5", error: "<i>bad" }],
        isOutdated: () => false,
        isReadOnly: () => false
      }),
      actions
    );
    document.getElementById("from")!.focus();
    list.show();
  });

  it("puts open, closed, and unreadable reviews in cards, unresolved first", () => {
    const cards = Array.from(view()!.querySelectorAll(".progressCard"));
    expect(cards.map(ids)).toEqual([["3", "4", "1"], ["2"], []]);
    expect(view()!.textContent).toContain("<b>3");
    expect(view()!.textContent).toContain("<i>bad");
    expect(view()!.textContent).toContain("2 unresolved");
  });

  it("opens a row, and acts on it without opening it", () => {
    const row = view()!.querySelector('[data-review="3"]')!;
    row.querySelector<HTMLElement>('[data-list="close"]')!.click();
    expect(actions.close).toHaveBeenCalledExactlyOnceWith(reviews[2]);
    expect(actions.open).not.toHaveBeenCalled();
    row.querySelector<HTMLElement>(".reviewRowName")!.click();
    expect(actions.open).toHaveBeenCalledExactlyOnceWith(reviews[2]);
  });

  it("asks on the delete button itself, until it loses the focus", () => {
    const button = view()!.querySelector<HTMLElement>('[data-review="1"] [data-list="delete"]')!;
    button.click();
    expect(button.textContent).toBe("Confirm");
    expect(document.activeElement).toBe(button);
    button.blur();
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();

    button.click();
    button.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    expect(button.textContent).toBe("");
    expect(view()).not.toBeNull();
    expect(actions.delete).not.toHaveBeenCalled();

    button.click();
    button.click();
    expect(actions.delete).toHaveBeenCalledExactlyOnceWith(reviews[0]);
    expect(actions.open).not.toHaveBeenCalled();
  });

  it("returns to where it came from: by its button, a click outside, and Escape", () => {
    view()!.querySelector<HTMLElement>('[data-list="dismiss"]')!.click();
    expect(view()).toBeNull();
    expect(document.activeElement!.id).toBe("from");
    expect(sent).toEqual([
      { command: "viewOpen", view: "reviews", open: true },
      { command: "viewOpen", view: "reviews", open: false }
    ]);

    list.show();
    view()!.click();
    expect(view()).toBeNull();

    const page = vi.fn();
    document.addEventListener("keyup", page);
    list.show();
    expect(document.activeElement).toBe(view());
    view()!.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    document.removeEventListener("keyup", page);
    expect(view()).toBeNull();
    expect(page).not.toHaveBeenCalled();
  });

  it("keeps the keyboard when a change redraws it", () => {
    view()!.querySelector<HTMLElement>('[data-list="delete"]')!.focus();
    reviews = [];
    list.render();
    expect(document.activeElement).toBe(view());
  });
});
