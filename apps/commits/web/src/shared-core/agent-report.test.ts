import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  inspectAgentInstructions,
  isReportFile,
  readAgentReport,
  removeAgentInstructions,
  setAgentInstructions
} from "@an-dr/commits-core-protocol/agentReport";

const updatedAt = "2026-12-15T16:20:00Z";
const minimal = { format: 1, task: "Sort the wallpapers", state: "working", updatedAt };
const full = {
  ...minimal,
  doneWhen: "Every picture is in a folder of its colour",
  state: "waiting",
  startedAt: "2026-12-15T16:02:11.123Z",
  finishedAt: "2026-12-15T17:00:00Z",
  agent: "Claude Code",
  plan: [
    { name: "Read", state: "done" },
    { name: "Sort", state: "current" },
    { name: "Clean", state: "next" },
  ],
  step: "120 of 400 pictures",
  waitingFor: ["Which folder?"],
  decisions: ["Copy instead of move"],
  extensions: ["photo-sorter"],
};
const sorter = { title: "Colours", items: ["By hue", { label: "Blue", text: "41" }], threshold: 0.4 };

const read = (progress: unknown, files: Record<string, string> = {}, now = updatedAt) =>
  readAgentReport({ files: { "progress.json": JSON.stringify(progress), ...files } }, new Date(now));

describe("readAgentReport", () => {
  it("reads every field, and the extensions the file lists", () => {
    const { format: _format, ...fields } = full;
    const files = { "progress.photo-sorter.json": JSON.stringify(sorter), "progress.unlisted.json": '{"title":"No"}' };
    expect(read(full, files).progress).toEqual({
      ...fields,
      doneWhen: [full.doneWhen],
      decisions: [{ text: "Copy instead of move" }],
      extensions: [{ name: "photo-sorter", title: "Colours", items: sorter.items }],
      stale: false,
    });
  });

  it("reads finished work, conditions, and decisions with when and by whom", () => {
    const decision = { text: "Grey goes with black", at: "2026-12-15T16:30:00Z", agent: "Claude Code" };
    const finished = {
      ...minimal,
      state: "finished",
      finishedAt: "2026-12-15T17:00:00Z",
      doneWhen: ["Sorted", "No duplicates"],
      decisions: ["Copy instead of move", decision],
    };
    const work = read(finished, {}, "2026-12-17T00:00:00Z").progress;
    expect(work?.state).toBe("finished");
    expect(work?.stale).toBe(false);
    expect(work?.doneWhen).toEqual(["Sorted", "No duplicates"]);
    expect(work?.decisions).toEqual([{ text: "Copy instead of move" }, decision]);
  });

  it("keeps a long task whole and ignores fields it does not know", () => {
    const task = "Sort every wallpaper by its colour. ".repeat(50);
    expect(read({ ...minimal, task, somethingLater: [1] }).progress?.task).toBe(task);
  });

  it("finds no work without a progress file", () => {
    expect(readAgentReport({ files: { "progress.kept.json": "{}" } }, new Date())).toEqual({ progress: null });
  });

  it("calls work stale after half an hour without an update, unless it waits", () => {
    expect(read(minimal, {}, "2026-12-15T16:50:00Z").progress?.stale).toBe(false);
    expect(read(minimal, {}, "2026-12-15T16:50:01Z").progress?.stale).toBe(true);
    expect(read(full, {}, "2026-12-17T16:50:01Z").progress?.stale).toBe(false);
  });

  it("leaves out a broken extension and keeps the others", () => {
    const listed = { ...minimal, extensions: ["no-title", "gone", "../progress", "good", "broken"] };
    const files = {
      "progress.no-title.json": '{"items":[]}',
      "progress.good.json": '{"title":"Good"}',
      "progress.broken.json": "{",
    };
    expect(read(listed, files).progress?.extensions).toEqual([{ name: "good", title: "Good", items: [] }]);
  });

  it("says why a file cannot be read", () => {
    const error = (text: string) => readAgentReport({ files: { "progress.json": text } }, new Date()).error;
    expect(error("{")).toBe(".transparent-agent/progress.json cannot be read: not valid JSON");
    expect(error("[]")).toContain("not an object");
    expect(error('{"format":2,"state":7}')).toContain("has format 2, and this version reads format 1");
    expect(readAgentReport({ files: {}, error: "access denied" }, new Date())).toEqual({ error: "access denied" });
  });
});

/** The pinned schema decides, so that moving the standard shows what the reader lacks. */
describe("the reader and the standard's schema", () => {
  const schema = (name: string) =>
    JSON.parse(readFileSync(resolve("vendor/transparent-agent/schema", `${name}.schema.json`), "utf8"));
  const progress = schema("progress");
  const extension = schema("extension");
  const shown = (content: unknown) =>
    read({ ...minimal, extensions: ["x"] }, { "progress.x.json": JSON.stringify(content) }).progress!.extensions!.length;

  it("know the same fields", () => {
    expect(Object.keys(full).sort()).toEqual(Object.keys(progress.properties).sort());
    // `keep` is for the owner of an extension, not for a reader.
    expect(Object.keys(extension.properties).sort()).toEqual(["items", "keep", "title"]);
    expect(progress.properties.format.const).toBe(minimal.format);
  });

  it("require the same fields", () => {
    for (const name of Object.keys(full)) {
      const without = Object.fromEntries(Object.entries(full).filter(([key]) => key !== name));
      expect([name, read(without).error !== undefined]).toEqual([name, progress.required.includes(name)]);
    }
    expect(extension.required).toEqual(["title"]);
    expect(shown({ items: [] })).toBe(0);
  });

  it("refuse a value of another type", () => {
    for (const name of Object.keys(progress.properties)) {
      expect([name, read({ ...full, [name]: {} }).error !== undefined]).toEqual([name, true]);
    }
    expect(read({ ...minimal, updatedAt: "2026-12-15T17:20:00+01:00" }).error).toContain("updatedAt");
  });

  it("know the same states", () => {
    for (const state of progress.properties.state.enum) expect(read({ ...full, state }).error).toBeUndefined();
    for (const state of progress.properties.plan.items.properties.state.enum) {
      expect(read({ ...full, plan: [{ name: "Read", state }] }).error).toBeUndefined();
    }
  });
});

describe("isReportFile", () => {
  it("takes the progress file and its extensions only", () => {
    const names = ["progress.json", "progress.photo-sorter.json", "progress.json.tmp", "notes.json", "progress.md"];
    expect(names.filter(isReportFile)).toEqual(["progress.json", "progress.photo-sorter.json"]);
  });
});

describe("transparent-agent AGENTS.md instructions", () => {
  it("detects missing, current, and outdated sections and updates or removes them cleanly", () => {
    expect(inspectAgentInstructions(null)).toBe("missing");
    expect(inspectAgentInstructions("# Project\n")).toBe("missing");

    const installed = setAgentInstructions("# Project\n");
    expect(inspectAgentInstructions(installed)).toBe("current");
    expect(installed).toContain("# Project");

    const outdated = installed.replace("Report work of several steps", "Old instructions");
    expect(inspectAgentInstructions(outdated)).toBe("outdated");

    const updated = setAgentInstructions(outdated);
    expect(inspectAgentInstructions(updated)).toBe("current");

    const removed = removeAgentInstructions(updated);
    expect(removed).toBe("# Project\n");
    expect(inspectAgentInstructions(removed)).toBe("missing");

    expect(removeAgentInstructions(setAgentInstructions(null))).toBeNull();
  });

  it("reads optional step status on active plan items and drops it on done items", () => {
    const parsed = read({
      ...minimal,
      plan: [
        { name: "First", state: "done", status: "Testing" },
        { name: "Second", state: "current", status: "Implementation" },
        { name: "Third", state: "next" }
      ]
    });
    expect(parsed.progress?.plan).toEqual([
      { name: "First", state: "done" },
      { name: "Second", state: "current", status: "Implementation" },
      { name: "Third", state: "next" }
    ]);
  });

  it("reads flow and progress typed items in extensions", () => {
    const ext = {
      title: "an-dr agents",
      items: [
        {
          kind: "flow",
          label: "Spec",
          steps: [
            { name: "Request", state: "done" },
            { name: "Plan", state: "current", status: "Waiting" },
            { name: "Build", state: "next" }
          ]
        },
        { kind: "progress", label: "Build iterations", done: 1, total: 3, text: "core" },
        { label: "Page", text: "tmp-agent-progress.html" }
      ]
    };
    const parsed = read({ ...minimal, extensions: ["an-dr-agents"] }, { "progress.an-dr-agents.json": JSON.stringify(ext) });
    expect(parsed.progress?.extensions).toEqual([{ name: "an-dr-agents", title: "an-dr agents", items: ext.items }]);
  });

  it("preserves CRLF line endings and handles trailing spaces on AGENTS.md section markers", async () => {
    const {
      inspectAgentInstructions,
      removeAgentInstructions,
      setAgentInstructions
    } = await import("@an-dr/commits-core-protocol/agentReport");

    const crlf = "# Project\r\n\r\nNotes.\r\n";
    const installed = setAgentInstructions(crlf);
    expect(installed).not.toMatch(/(?<!\r)\n/);
    expect(inspectAgentInstructions(installed)).toBe("current");

    const withTrailingSpaces =
      "<!-- ai-section:begin id=commits mode=permanent -->   \nOld body\n<!-- ai-section:end id=commits -->  \n";
    expect(inspectAgentInstructions(withTrailingSpaces)).toBe("outdated");
    const updated = setAgentInstructions(withTrailingSpaces);
    expect(updated.match(/ai-section:begin/g)?.length).toBe(1);
    expect(inspectAgentInstructions(updated)).toBe("current");
    expect(removeAgentInstructions(withTrailingSpaces)).toBeNull();
  });
});
