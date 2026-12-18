import type { AgentReport } from "@an-dr/commits-core-protocol/agentReport";
import { AgentProgressController } from "@an-dr/commits-core-ui-graph-view/agentProgress";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as object[]);
vi.mock("@an-dr/commits-core-ui-widgets/utils/host", async (original) => ({
  ...(await original<object>()),
  sendMessage: (message: object) => sent.push(message)
}));

const work = {
  format: 1,
  task: "Sort the wallpapers",
  state: "working",
  updatedAt: new Date().toISOString(),
  agent: "Codex",
  plan: [
    { name: "Reading", state: "done" },
    { name: "Sorting", state: "current" },
    { name: "Cleaning", state: "next" }
  ],
  step: "120 of 400 pictures",
  decisions: ["<b>Copy</b> instead of move"]
};

const NO_WORK: AgentReport = { files: {} };
const reported = (progress: object): AgentReport => ({
  files: { "progress.json": JSON.stringify(progress) }
});

const status = () => document.getElementById("agentStatus") as HTMLButtonElement;
const view = () => document.querySelector<HTMLElement>(".progressView");
const menuItems = () =>
  Array.from(document.querySelectorAll<HTMLElement>("#contextMenu .contextMenuItem"));

describe("the AI agent in the main bar", () => {
  let controller: AgentProgressController;

  beforeEach(() => {
    sent.length = 0;
    document.body.innerHTML = '<button id="agentStatus" hidden></button><ul id="contextMenu"></ul>';
    setLocalizedStrings(createLocalizedStrings((text) => text));
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    controller = new AgentProgressController();
  });

  it("asks for the progress, and takes room only while work is running", () => {
    expect(sent).toEqual([{ command: "agentProgress" }]);
    controller.receive(NO_WORK);
    expect(status().hidden).toBe(true);

    controller.receive(reported(work));
    expect(status().hidden).toBe(false);
    expect(status().textContent).toBe("2/3");
    expect(status().title).toContain("Codex: Sorting 2/3");
    controller.receive(NO_WORK);
    expect(status().hidden).toBe(true);
  });

  it("tells working from silent, and both from a question or a problem", () => {
    const urgency = (report: AgentReport) => {
      controller.receive(report);
      return status().dataset.urgency;
    };
    expect(urgency(reported(work))).toBe("working");
    expect(urgency(reported({ ...work, updatedAt: "2020-01-01T00:00:00Z" }))).toBe("stale");
    expect(urgency(reported({ ...work, state: "waiting", waitingFor: ["Which?"] }))).toBe(
      "advisory"
    );
    expect(urgency(reported({ format: 2 }))).toBe("advisory");
  });

  it("opens the progress view on a click, and Back returns to the graph", () => {
    controller.receive(reported(work));
    status().click();
    const parts = Array.from(view()!.querySelectorAll<HTMLElement>(".progressPart"));
    expect(parts.map((part) => part.dataset.state)).toEqual(["done", "current", "next"]);
    expect(parts[1].textContent).toContain("120 of 400 pictures");
    expect(view()!.textContent).toContain("<b>Copy</b> instead of move");
    expect(sent.at(-1)).toEqual({ command: "viewOpen", view: "progress", open: true });

    view()!.querySelector<HTMLElement>('[data-action="back"]')!.click();
    expect(view()).toBeNull();
    expect(sent.at(-1)).toEqual({ command: "viewOpen", view: "progress", open: false });
  });

  it("follows the work while it is open, also to its end", () => {
    controller.receive(reported(work));
    controller.openView();
    controller.receive(reported(work));
    controller.openView();
    expect(document.querySelectorAll(".progressView")).toHaveLength(1);
    controller.receive(NO_WORK);
    expect(view()!.textContent).toContain("No AI agent reports work");
    controller.receive(reported({ format: 2 }));
    expect(view()!.textContent).toContain("has format 2");
  });

  it("shows a long task and its end in full", () => {
    const task = "Sort every wallpaper by its main colour. ".repeat(20).trim();
    const doneWhen = "Every picture is in the folder of its colour. ".repeat(20).trim();
    controller.receive(reported({ ...work, task, doneWhen }));
    status().click();
    expect(view()!.querySelector(".progressTask")!.textContent).toBe(task);
    expect(view()!.querySelector(".progressGoal")!.textContent).toContain(doneWhen);
  });

  it("closes on Escape without unwinding the graph below", () => {
    const page = vi.fn();
    document.addEventListener("keyup", page);
    controller.receive(reported(work));
    controller.openView();
    view()!.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true }));
    document.removeEventListener("keyup", page);
    expect(view()).toBeNull();
    expect(page).not.toHaveBeenCalled();
  });

  it("shows uninitialized AI status and offers matching right-click actions", () => {
    controller.receive({ files: {}, instructions: "missing" });
    expect(status().hidden).toBe(false);
    expect(status().dataset.urgency).toBe("uninitialized");

    status().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Install Transparent Agent instructions"
    ]);
    menuItems()[0].click();
    expect(sent.at(-1)).toEqual({ command: "agentInstructions", action: "install" });

    controller.receive({ files: {}, instructions: "outdated" });
    expect(status().dataset.urgency).toBe("advisory");
    status().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Update Transparent Agent instructions",
      "Delete Transparent Agent instructions"
    ]);

    controller.receive({ files: {}, instructions: "current" });
    expect(status().dataset.urgency).toBe("normal");
    status().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "Delete Transparent Agent instructions"
    ]);
  });

  it("releases the follow toggle on manual scroll and resumes when clicked", () => {
    controller.receive(reported(work));
    controller.openView();
    const followBtn = () => view()!.querySelector<HTMLButtonElement>(".progressFollowBtn")!;
    const partsList = () => view()!.querySelector<HTMLElement>(".progressParts")!;

    expect(followBtn().getAttribute("aria-pressed")).toBe("true");
    partsList().scrollTop = 40;
    partsList().dispatchEvent(new Event("scroll"));
    expect(followBtn().getAttribute("aria-pressed")).toBe("false");

    followBtn().click();
    expect(followBtn().getAttribute("aria-pressed")).toBe("true");
  });

  it("renders a step status badge on active plan items", () => {
    controller.receive(
      reported({
        ...work,
        plan: [
          { name: "Reading", state: "done" },
          { name: "Sorting", state: "current", status: "Testing" },
          { name: "Cleaning", state: "next" }
        ]
      })
    );
    controller.openView();
    const badges = Array.from(view()!.querySelectorAll<HTMLElement>(".progressPartStatus"));
    expect(badges.map((b) => b.textContent)).toEqual(["Testing"]);
  });
});
