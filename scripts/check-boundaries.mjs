// Checks that the shared packages and the two apps depend on each other only
// the way the architecture allows (ADR-015):
//
// - a package imports only the packages beneath it in LAYERS;
// - an import of another package names one of the modules its package.json
//   "exports" lists, which is that package's public interface;
// - a relative import never leaves the package or app it is written in.
//
// The rules live here, in one place; the build resolves packages through
// tsconfig paths and esbuild aliases, which would otherwise accept any file.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** What each package may import, innermost layer first. Apps may import any package. */
export const LAYERS = {
  "core-protocol": [],
  "core-backend": ["core-protocol"],
  "core-review": ["core-protocol"],
  "core-ui-widgets": ["core-protocol", "core-review"],
  "core-ui-graph-view": ["core-protocol", "core-review", "core-ui-widgets"],
  "webview-shell": ["core-protocol"]
};

/**
 * Page globals and the only components that may read them. The host's whole
 * settings object belongs to the view that composes the page; widgets receive
 * the settings they need through configureWidgets.
 */
export const GLOBALS = {
  viewState: ["core-ui-graph-view", "app"]
};

/** Source trees checked, each with the component it belongs to. */
const TREES = [
  ...Object.keys(LAYERS).map((name) => ({ dir: `packages/${name}`, component: name })),
  { dir: "apps/commits/web", component: "app" },
  { dir: "apps/vscode/src", component: "app", boundary: "apps/vscode" },
  { dir: "apps/vscode/tests", component: "app", boundary: "apps/vscode" },
  { dir: "apps/vscode/tests-ext", component: "app", boundary: "apps/vscode" }
];

const SKIP = new Set(["node_modules", "out", "dist"]);
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["']([^"']+)["']/g;

function sourceFiles(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...sourceFiles(path));
    else if (/\.(ts|mts|tsx)$/.test(name) && !name.endsWith(".d.ts")) files.push(path);
  }
  return files;
}

function publicModules(name) {
  const json = JSON.parse(readFileSync(join(root, "packages", name, "package.json"), "utf8"));
  return Object.keys(json.exports ?? {});
}

/** Does the subpath of an import match an "exports" key, wildcards included? */
function isExported(keys, subpath) {
  const wanted = subpath === "" ? "." : `./${subpath}`;
  return keys.some((key) =>
    key.endsWith("/*") ? wanted.startsWith(key.slice(0, -1)) : key === wanted
  );
}

export function check() {
  const exportsOf = Object.fromEntries(Object.keys(LAYERS).map((name) => [name, publicModules(name)]));
  const problems = [];
  for (const tree of TREES) {
    const base = join(root, tree.dir);
    const boundary = join(root, tree.boundary ?? tree.dir);
    for (const file of sourceFiles(base)) {
      const text = readFileSync(file, "utf8");
      const where = relative(root, file).split(sep).join("/");
      for (const [name, readers] of Object.entries(GLOBALS)) {
        if (readers.includes(tree.component)) continue;
        const use = new RegExp(`(?<![\\w.])${name}\\b`).exec(text);
        if (use !== null) {
          const line = text.slice(0, use.index).split("\n").length;
          problems.push(`${where}:${line} ${tree.component} reads the ${name} global`);
        }
      }
      for (const match of text.matchAll(IMPORT)) {
        const spec = match[1];
        const line = text.slice(0, match.index).split("\n").length;
        if (spec.startsWith(".")) {
          const target = resolve(dirname(file), spec);
          if (!(target + sep).startsWith(boundary + sep)) {
            problems.push(`${where}:${line} reaches outside ${tree.boundary ?? tree.dir} with "${spec}"`);
          }
          continue;
        }
        const pkg = /^@an-dr\/commits-([a-z-]+)(?:\/(.*))?$/.exec(spec);
        if (pkg === null) continue;
        const [, name, subpath = ""] = pkg;
        if (!(name in LAYERS)) {
          problems.push(`${where}:${line} imports unknown package "${spec}"`);
          continue;
        }
        if (tree.component !== "app" && name !== tree.component && !LAYERS[tree.component].includes(name)) {
          problems.push(`${where}:${line} ${tree.component} may not depend on ${name} ("${spec}")`);
        }
        if (name === tree.component) {
          problems.push(`${where}:${line} imports its own package by name; use a relative path ("${spec}")`);
        } else if (!isExported(exportsOf[name], subpath)) {
          problems.push(`${where}:${line} "${spec}" is not in ${name}'s exports`);
        }
      }
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = check();
  if (problems.length > 0) {
    console.error(`Dependency boundary violations (${problems.length}):`);
    for (const problem of problems) console.error(`  ${problem}`);
    console.error("Fix the import, or change LAYERS or the package's exports in the same change as the architecture.");
    process.exit(1);
  }
  console.log("Dependency boundaries hold.");
}
