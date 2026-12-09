import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildGraphShell } from "@an-dr/commits-webview-shell/shell";
import { WEBVIEW } from "./webview-contract";

/** Source of a file this contract depends on, read relative to this test. */
const source = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

describe("webview contract", () => {
  const shell = buildGraphShell((message) => message);
  const rows = source("../../../../packages/core-ui-widgets/src/commitRows.ts");
  const page = source("./main.ts");

  it("finds the shell's mount points", () => {
    for (const id of [WEBVIEW.controlsId, WEBVIEW.activityStatusId, WEBVIEW.viewId, "repoSelect"]) {
      expect(shell, id).toContain(`id="${id}"`);
    }
  });


  it("finds the graph rows navigation selects", () => {
    expect(rows).toContain('class="unsavedChanges"');
    expect(rows).toContain('data-hash="');
    expect(rows).toContain('<span class="description"');
  });

  it("finds this app's own menu entries and recent list", () => {
    expect(page).toContain(`id="${WEBVIEW.recentRepositoriesId}"`);
    for (const selector of WEBVIEW.sourceRefreshTriggers.split(", ").filter((selector) => selector !== "#repoSelect")) {
      expect(page, selector).toContain(`id="${selector.slice(1)}"`);
    }
  });
});
