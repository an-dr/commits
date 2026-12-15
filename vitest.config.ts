import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

/** Resolves a repository-relative path to an absolute one. */
const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

/**
 * Mirrors the module aliases declared in tsconfig.json.
 *
 * Vitest resolves through Node rather than TypeScript, so value imports through
 * an alias fail without these entries even when tsc accepts them.
 */
export default defineConfig({
  resolve: {
    alias: [
      {
        find: /^@an-dr\/commits-webview-shell\/assets\/(.*)$/,
        replacement: at("./packages/webview-shell/assets/$1"),
      },
      {
        find: /^@an-dr\/commits-webview-shell$/,
        replacement: at("./packages/webview-shell/src/index.ts"),
      },
      {
        find: /^@an-dr\/commits-webview-shell\/(.*)$/,
        replacement: at("./packages/webview-shell/src/$1"),
      },
      ...["protocol", "backend", "review", "ui-widgets", "ui-graph-view"].map((pkg) => ({
        find: new RegExp(`^@an-dr\\/commits-core-${pkg}\\/(.*)$`),
        replacement: at(`./packages/core-${pkg}/src/$1`),
      })),
    ],
  },
  test: {
    // The bones submodule carries its own examples and their tests; they
    // belong to the engine's suite, not to this one.
    // apps/vscode is its own npm project and runs its tests with its own config.
    exclude: [...configDefaults.exclude, "vendor/**", "apps/vscode/**"],
  },
});
