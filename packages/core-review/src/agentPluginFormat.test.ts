import { readFileSync } from "node:fs";
import { parseReview } from "@an-dr/commits-core-protocol/review";
import { describe, expect, it } from "vitest";
import { createReview } from "./edit";
import { renderMarkdown } from "./export";

const page = readFileSync(
  new URL("../../../assets/agent-plugins/commits/skills/commits-app/references/review-format.md", import.meta.url),
  "utf8"
);

describe("the review format agents are taught", () => {
  it("is one Commits opens for editing and can export", () => {
    const content = /```json\r?\n([\s\S]*?)```/.exec(page)![1];
    const parsed = parseReview({ id: "example", content });

    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.readOnly).toBe(false);
    expect(renderMarkdown(parsed.review)).toContain("## src/search.ts");
    // Every field a new review has, so a field added later is taught too.
    const fresh = createReview(parsed.review.target, { now: () => new Date(0), author: "T" });
    expect(Object.keys(parsed.review).sort()).toEqual(Object.keys(fresh).sort());
  });
});
