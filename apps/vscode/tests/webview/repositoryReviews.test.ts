import { serializeReview, type Review } from "@an-dr/commits-core-protocol/review";
import { createReview } from "@an-dr/commits-core-review/edit";
import { RepositoryReviews } from "@an-dr/commits-core-ui-widgets/review/repositoryReviews";
import { setWebviewHost } from "@an-dr/commits-core-ui-widgets/utils/host";
import { beforeEach, describe, expect, it } from "vitest";

type Request = { command: string; repo: string; requestId: number; op: string; id?: string };

const HEAD = "b".repeat(40);
const branchReview: Review = createReview(
  { kind: "branch", base: "a".repeat(40), head: HEAD, branch: "feat", diff: "merge" },
  { now: () => new Date(0), author: "T" }
);

let requests: Request[] = [];
let heads: { [branch: string]: string } = {};

function answer(request: Request) {
  const files = [
    { id: branchReview.id, content: serializeReview(branchReview) },
    { id: "broken", content: "{" }
  ];
  window.dispatchEvent(
    new MessageEvent("message", { data: { ...request, error: null, files, heads } })
  );
}

describe("the reviews of a repository", () => {
  let stored: RepositoryReviews;
  let answered = true;

  beforeEach(() => {
    requests = [];
    heads = { feat: HEAD };
    answered = true;
    stored = new RepositoryReviews();
    setWebviewHost({
      postMessage: (message) => {
        const request = message as unknown as Request;
        requests.push(request);
        if (answered) {
          queueMicrotask(() => answer(request));
        }
      },
      getState: () => null,
      setState: () => {},
      getStyleValue: () => ""
    });
  });

  it("reads them, and names those that cannot be read", async () => {
    expect(await stored.load("/repo")).toBe(true);
    expect(stored.find(branchReview.id)?.target.branch).toBe("feat");
    expect(stored.unreadable.map(({ id }) => id)).toEqual(["broken"]);
    expect(stored.isOutdated(stored.reviews[0])).toBe(false);

    heads = { feat: "c".repeat(40) };
    await stored.load("/repo");
    expect(stored.isOutdated(stored.reviews[0])).toBe(true);
  });

  it("closes the review of a deleted branch", async () => {
    heads = { main: HEAD };
    await stored.load("/repo");
    expect(stored.reviews[0].closed?.reason).toBe("branchDeleted");
    expect(requests.some(({ op, id }) => op === "write" && id === branchReview.id)).toBe(true);
  });

  it("drops an answer that comes after another repository is selected", async () => {
    answered = false;
    const first = stored.load("/first");
    const late = requests.splice(0);
    answered = true;
    expect(await stored.load(null)).toBe(true);
    late.forEach(answer);
    expect(await first).toBe(false);
    expect(stored.reviews).toEqual([]);
  });
});
