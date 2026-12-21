import type { Review } from "@an-dr/commits-core-protocol/review";
import { ReviewStatus } from "@an-dr/commits-core-ui-widgets/review/reviewStatus";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** A review with `threads` comments, named by its first letter's status: o(pen) or r(esolved). */
function review(id: string, threads: string, closed = false): Review {
  return {
    schemaVersion: 1,
    id,
    target: { kind: "commit", base: "", head: id },
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: `2026-12-01T00:00:0${id}Z`,
    verdict: "none",
    closed: closed ? { at: "2026-12-02T00:00:00Z", reason: "manual" } : undefined,
    reviewedFiles: [],
    threads: Array.from(threads, (status) => ({ status: status === "o" ? "open" : "resolved" }))
  } as unknown as Review;
}

const button = () => document.getElementById("reviewStatus") as HTMLButtonElement;
const menu = () => document.querySelector<HTMLElement>(".reviewMenu");
const menuItems = () => Array.from(menu()!.querySelectorAll<HTMLElement>("[role=menuitem]"));

const press = (key: string) =>
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));

describe("the reviews in the status pill", () => {
  const open = vi.fn();
  const showAll = vi.fn();
  const removeAll = vi.fn();
  let status: ReviewStatus;

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML =
      '<button id="reviewStatus" hidden></button><p id="elsewhere"></p><ul id="contextMenu"></ul><div id="dialogBacking"></div><div id="dialog"></div>';
    setLocalizedStrings(createLocalizedStrings((text) => text));
    status = new ReviewStatus(button(), {
      describe: ({ id }) => ({ name: `Review ${id}`, details: "<i>Commit</i>" }),
      isOpen: ({ id }) => id === "2",
      open,
      showAll,
      removeAll
    });
  });

  it("is absent without reviews, grey while all is resolved, and amber with a number otherwise", () => {
    status.render([], false);
    expect(button().hidden).toBe(true);

    status.render([review("1", "rr"), review("2", "o", true)], false);
    expect(button().hidden).toBe(false);
    expect(button().dataset.urgency).toBe("normal");
    expect(button().textContent).toBe("");

    status.render([review("1", "or"), review("2", "oo")], false);
    expect(button().dataset.urgency).toBe("advisory");
    expect(button().textContent).toBe("3");
  });

  it("stays reachable when only closed or unreadable reviews are left", () => {
    status.render([review("1", "", true)], false);
    expect(button().hidden).toBe(false);
    status.render([], true);
    expect(button().hidden).toBe(false);
    button().click();
    expect(menuItems()).toHaveLength(1);
    menuItems()[0].click();
    expect(showAll).toHaveBeenCalledOnce();
  });

  it("lists the open reviews, unresolved first and then the latest, and opens one", () => {
    const unresolved = review("1", "o");
    status.render([review("2", "r"), review("3", ""), unresolved, review("4", "o", true)], false);
    button().click();
    expect(menuItems().map((item) => item.dataset.review)).toEqual(["1", "3", "2", undefined]);
    expect(menuItems()[0].textContent).toContain("1 unresolved");
    expect(menuItems()[0].textContent).toContain("<i>Commit</i>");

    menuItems()[0].click();
    expect(open).toHaveBeenCalledExactlyOnceWith(unresolved);
    expect(menu()).toBeNull();
  });

  it("opens under another button too, and marks the review that is open", () => {
    const other = document.createElement("button");
    document.body.append(other);
    status.render([review("1", "o"), review("2", "r")], false);
    status.toggleMenu(other);
    expect(other.getAttribute("aria-expanded")).toBe("true");
    expect(menuItems().map((item) => item.getAttribute("aria-current"))).toEqual([
      null,
      "true",
      null
    ]);
    menuItems()[2].click();
    expect(showAll).toHaveBeenCalledOnce();
    expect(other.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(other);
  });

  it("closes on a second click, a click elsewhere, and Escape, which goes no further", () => {
    status.render([review("1", "o")], false);
    button().click();
    button().click();
    expect(menu()).toBeNull();

    button().click();
    document.getElementById("elsewhere")!.click();
    expect(menu()).toBeNull();

    const page = vi.fn();
    document.addEventListener("keyup", page);
    button().click();
    menuItems()[0].dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    document.removeEventListener("keyup", page);
    expect(menu()).toBeNull();
    expect(page).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button());
  });

  it("moves through the items with the arrow keys, and follows a change while open", () => {
    status.render([review("1", "o"), review("2", "r")], false);
    button().click();
    expect(document.activeElement).toBe(menuItems()[0]);
    press("ArrowUp");
    expect(document.activeElement).toBe(menuItems()[2]);
    press("ArrowDown");
    press("ArrowDown");
    expect(document.activeElement).toBe(menuItems()[1]);

    status.render([review("1", "r"), review("2", "r")], false);
    expect(document.activeElement).toBe(menuItems()[1]);
    status.render([], false);
    expect(menu()).toBeNull();
  });

  it("offers Show all reviews and confirmed Remove all reviews on right-click", () => {
    status.render([review("1", "o"), review("2", "r")], false);
    button().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    const ctxItems = Array.from(
      document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")
    );
    expect(ctxItems.map((el) => el.textContent)).toEqual([
      "Show all reviews...",
      "Remove all reviews..."
    ]);

    ctxItems[0].click();
    expect(showAll).toHaveBeenCalledOnce();

    button().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")[1].click();
    expect(removeAll).not.toHaveBeenCalled();
    expect(document.getElementById("dialog")!.textContent).toContain("Remove all 2 review(s)");
    document.getElementById("dialogAction")!.click();
    expect(removeAll).toHaveBeenCalledOnce();
  });

  it("hides Remove all when no reviews are writable and uses the writable count", () => {
    status.render([review("1", "o"), review("2", "r")], false, 0);
    button().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(
      Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")).map(
        (el) => el.textContent
      )
    ).toEqual(["Show all reviews..."]);

    status.render([review("1", "o"), review("2", "r")], false, 1);
    button().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem")[1].click();
    expect(document.getElementById("dialog")!.textContent).toContain("Remove all 1 review(s)");
  });
});
