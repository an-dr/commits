import type { Review } from "@an-dr/commits-core-protocol/review";
import { createReview } from "@an-dr/commits-core-review/edit";
import {
  isInPageReviewOpen,
  openReview,
  openReviewId
} from "@an-dr/commits-core-ui-graph-view/reviews/reviewHost";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as { command: string; open?: boolean }[]);
vi.mock("@an-dr/commits-core-ui-widgets/utils/host", async (original) => ({
  ...(await original<object>()),
  sendMessage: (message: { command: string; requestId?: number; op?: string }) => {
    sent.push(message);
    if (message.requestId !== undefined) {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { ...message, error: null, name: "T", paths: [], fileChanges: [], files: [] }
        })
      );
    }
  }
}));

const review: Review = createReview(
  { kind: "commit", base: "a".repeat(40), head: "b".repeat(40), diff: "full" },
  { now: () => new Date(0), author: "T" }
);

const opens = () => sent.filter((m) => m.command === "viewOpen").map((m) => m.open);

describe("a review in the Commits tab", () => {
  beforeEach(() => {
    sent.length = 0;
    setLocalizedStrings(createLocalizedStrings((text) => text));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
  });

  it("opens over the graph, and Back returns to it", async () => {
    const onChanged = vi.fn();
    await openReview("/repo", review, false, { onChanged, onShowReviews: vi.fn() });
    expect(isInPageReviewOpen()).toBe(true);
    expect(opens()).toEqual([true]);

    await vi.waitFor(() =>
      document.querySelector<HTMLElement>('.reviewView [data-action="back"]')!.click()
    );

    expect(isInPageReviewOpen()).toBe(false);
    expect(document.querySelector(".reviewView")).toBeNull();
    expect(opens()).toEqual([true, false]);
    expect(onChanged).toHaveBeenCalledOnce();
  });

  it("offers the other reviews under its own button, and stays open", async () => {
    const onShowReviews = vi.fn();
    await openReview("/repo", review, false, { onChanged: vi.fn(), onShowReviews });
    await vi.waitFor(() =>
      document.querySelector<HTMLElement>('.reviewView [data-action="reviews"]')!.click()
    );
    expect(onShowReviews).toHaveBeenCalledExactlyOnceWith(
      document.querySelector('[data-action="reviews"]')
    );
    expect(openReviewId()).toBe(review.id);
  });
});
