import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";

import type { AiAnswer } from "@an-dr/commits-core-protocol/aiSetup";
import type { LibAi } from "@bones-engine/lib-ai";

export interface AiRequest {
  readonly action: "inspect" | "install" | "uninstall";
  readonly plugins: readonly string[];
  readonly targets: readonly ["workspace"];
  readonly method?: "copy";
  readonly overwriteEdited?: boolean;
  readonly removeEdited?: boolean;
}

type LibAiModule = {
  createLibAi: () => Promise<LibAi>;
};

/**
 * Loads `@bones-engine/lib-ai` (WebAssembly) lazily to inspect, install, and
 * remove AI skills and `AGENTS.md` sections inside a workspace. The packaged
 * extension loads `out/lib-ai/index.mjs`; source-level tests fall back to
 * `node_modules/@bones-engine/lib-ai/dist/index.mjs`.
 */
export class BonesAi {
  private readonly pluginsFolder: string;
  private readonly moduleUrl: string;
  private instance: Promise<LibAi> | null = null;

  constructor(extensionPath: string, moduleUrl?: string) {
    this.pluginsFolder = path.join(extensionPath, "ai", "agent-plugins");
    if (moduleUrl !== undefined) {
      this.moduleUrl = moduleUrl;
    } else {
      const packaged = path.join(extensionPath, "out", "lib-ai", "index.mjs");
      const entry = fs.existsSync(packaged)
        ? packaged
        : path.join(extensionPath, "node_modules", "@bones-engine", "lib-ai", "dist", "index.mjs");
      this.moduleUrl = pathToFileURL(entry).href;
    }
  }

  /** The folders of the plugins this extension offers, by name. */
  public plugins(): ReadonlyMap<string, string> {
    const names = fs.existsSync(this.pluginsFolder) ? fs.readdirSync(this.pluginsFolder) : [];
    return new Map(names.map((name) => [name, path.join(this.pluginsFolder, name)]));
  }

  /** Runs one operation in the given workspace. A failure is an answer with an `error`, not a throw. */
  public async perform(request: AiRequest, workspace: string): Promise<AiAnswer> {
    try {
      const libAi = await this.load();
      const setup = {
        plugins: [...this.plugins().values()],
        workspace
      };
      return JSON.parse(libAi.performJson(setup, JSON.stringify(request))) as AiAnswer;
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  private load(): Promise<LibAi> {
    if (this.instance === null) {
      // Dynamic import with a runtime file:// URL preserves ESM resolution of
      // the sibling WASM modules inside `out/lib-ai/wasm/`.
      const loaded = (import(this.moduleUrl) as Promise<LibAiModule>).then((mod) =>
        mod.createLibAi()
      );
      this.instance = loaded.catch((error: unknown) => {
        this.instance = null;
        throw error;
      });
    }
    return this.instance;
  }
}
