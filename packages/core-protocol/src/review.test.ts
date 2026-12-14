import { describe, expect, it } from "vitest";
import {
  REVIEW_SCHEMA_VERSION,
  newReviewId,
  parseReview,
  serializeReview,
  type Review
} from "./review";

function review(overrides: Partial<Review> = {}): Review {
  return {
    schemaVersion: REVIEW_SCHEMA_VERSION,
    id: "20261214T190000Z-abcd",
    target: { kind: "branch", base: "a".repeat(40), head: "b".repeat(40), branch: "feature/x", diff: "merge" },
    createdAt: "2026-12-14T19:00:00.000Z",
    updatedAt: "2026-12-14T19:00:00.000Z",
    verdict: "inProgress",
    reviewedFiles: [],
    threads: [],
    ...overrides
  };
}

describe("parseReview", () => {
  it("round-trips a serialised review as editable", () => {
    const original = review({ reviewedFiles: ["src/a.ts"] });
    const result = parseReview({ id: original.id, content: serializeReview(original) });
    expect(result).toEqual({ ok: true, review: original, readOnly: false });
  });

  it("opens a newer format read-only instead of rejecting it", () => {
    const newer = { ...review(), schemaVersion: REVIEW_SCHEMA_VERSION + 1, extra: 1 };
    const result = parseReview({ id: newer.id, content: JSON.stringify(newer) });
    expect(result.ok && result.readOnly).toBe(true);
  });

  it("reports a file that is not JSON", () => {
    expect(parseReview({ id: "x", content: "{" })).toMatchObject({ ok: false, id: "x" });
  });

  it("reports JSON that is not a review", () => {
    expect(parseReview({ id: "x", content: '{"schemaVersion":1}' })).toEqual({ ok: false, id: "x", error: "not a review" });
    expect(parseReview({ id: "x", content: "[]" })).toEqual({ ok: false, id: "x", error: "missing schemaVersion" });
  });
});

describe("newReviewId", () => {
  it("sorts by creation time and carries a random suffix", () => {
    const earlier = newReviewId(new Date("2026-12-14T19:00:00.123Z"), () => 0);
    const later = newReviewId(new Date("2026-12-14T19:00:01Z"), () => 0.5);
    expect(earlier).toBe("20261214T190000Z-0000");
    expect(earlier < later).toBe(true);
  });
});
