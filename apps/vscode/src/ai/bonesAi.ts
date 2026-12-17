import { execFile } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import type { AiAnswer } from "@an-dr/commits-core-protocol/aiSetup";

const TIMEOUT_MS = 60_000;

/**
 * The `bones-ai` command this extension ships: the only thing here that reads
 * or writes `AGENTS.md` and skills. Staged into `ai/` by
 * `cargo xtask dist --part vscode`, for the platforms named there.
 */
export class BonesAi {
  private readonly command: string;
  private readonly pluginsFolder: string;

  constructor(
    extensionPath: string,
    private readonly platform = `${process.platform}-${process.arch}`
  ) {
    const name = platform.startsWith("win32-") ? "bones-ai.exe" : "bones-ai";
    this.command = path.join(extensionPath, "ai", "bin", platform, name);
    this.pluginsFolder = path.join(extensionPath, "ai", "agent-plugins");
  }

  /** Why there are no AI features here, or `null` when there are. */
  public unavailable(): string | null {
    return fs.existsSync(this.command) ? null : this.platform;
  }

  /** The folders of the plugins this extension offers, by name. */
  public plugins(): ReadonlyMap<string, string> {
    const names = fs.existsSync(this.pluginsFolder) ? fs.readdirSync(this.pluginsFolder) : [];
    return new Map(names.map((name) => [name, path.join(this.pluginsFolder, name)]));
  }

  /** Runs one operation. A failure is an answer with an `error`, not a throw. */
  public run(args: readonly string[]): Promise<AiAnswer> {
    this.makeExecutable();
    return new Promise((resolve) => {
      execFile(
        this.command,
        [...args],
        { timeout: TIMEOUT_MS, windowsHide: true },
        (error, stdout, stderr) => {
          try {
            // It prints an answer also when it exits with a failure.
            resolve(JSON.parse(stdout));
          } catch {
            resolve({ error: stderr.trim() || error?.message || "bones-ai gave no answer" });
          }
        }
      );
    });
  }

  /** A package built or unpacked on Windows has lost the permission. */
  private makeExecutable() {
    if (process.platform === "win32") {
      return;
    }
    try {
      fs.accessSync(this.command, fs.constants.X_OK);
    } catch {
      try {
        fs.chmodSync(this.command, 0o755);
      } catch {
        // Running it then says what is wrong.
      }
    }
  }
}
