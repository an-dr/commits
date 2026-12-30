import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { BonesAi } from "@/ai/bonesAi";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeCommitsPlugin(extDir: string) {
  const pluginDir = path.join(extDir, "ai", "agent-plugins", "commits");
  const skillDir = path.join(pluginDir, "skills", "commits-app");
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(
    path.join(pluginDir, "plugin.json"),
    JSON.stringify({ name: "commits", version: "1.0.0", description: "Commits test plugin." }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(skillDir, "SKILL.md"),
    "---\nname: commits-app\ndescription: Work with Commits.\n---\n\nOriginal instructions.\n",
    "utf8"
  );
}

describe("BonesAi (@bones-engine/lib-ai WASM)", () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("installs, inspects, keeps edited skills, overwrites on request, and uninstalls", async () => {
    const extDir = makeTempDir("commits-ext-");
    const workspace = makeTempDir("commits-ws-");
    writeCommitsPlugin(extDir);

    const entry = path.resolve(
      __dirname,
      "..",
      "..",
      "node_modules",
      "@bones-engine",
      "lib-ai",
      "dist",
      "index.mjs"
    );
    const bonesAi = new BonesAi(extDir, pathToFileURL(entry).href);
    const installedSkill = path.join(workspace, ".ai", "skills", "commits-app", "SKILL.md");

    const installed = await bonesAi.perform(
      {
        action: "install",
        plugins: ["commits"],
        targets: ["workspace"],
        method: "copy",
        overwriteEdited: false
      },
      workspace
    );
    expect(installed.error).toBeUndefined();
    expect(fs.readFileSync(installedSkill, "utf8")).toContain("Original instructions.");
    expect(fs.existsSync(path.join(workspace, "AGENTS.md"))).toBe(true);

    const inspected = await bonesAi.perform(
      { action: "inspect", plugins: ["commits"], targets: ["workspace"] },
      workspace
    );
    expect(inspected.installed?.[0]?.skills[0]?.state).toBe("current");

    fs.writeFileSync(installedSkill, "User edit.\n", "utf8");
    const kept = await bonesAi.perform(
      {
        action: "install",
        plugins: ["commits"],
        targets: ["workspace"],
        method: "copy",
        overwriteEdited: false
      },
      workspace
    );
    expect(kept.changed?.[0]?.skills[0]?.action).toBe("kept-edited");
    expect(fs.readFileSync(installedSkill, "utf8")).toBe("User edit.\n");

    const overwritten = await bonesAi.perform(
      {
        action: "install",
        plugins: ["commits"],
        targets: ["workspace"],
        method: "copy",
        overwriteEdited: true
      },
      workspace
    );
    expect(overwritten.changed?.[0]?.skills[0]?.action).toBe("updated");
    expect(fs.readFileSync(installedSkill, "utf8")).toContain("Original instructions.");

    const removed = await bonesAi.perform(
      {
        action: "uninstall",
        plugins: ["commits"],
        targets: ["workspace"],
        removeEdited: false
      },
      workspace
    );
    expect(removed.error).toBeUndefined();
    expect(fs.existsSync(installedSkill)).toBe(false);
  });
});
