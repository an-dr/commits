// Writes l10n/bundle.l10n.json: the English source of every string the
// extension shows.
//
// Two sources:
//   1. calls to vscode.l10n.t(...) in ./src, read by `vscode-l10n-dev export`;
//   2. string literals passed to a translator alias, which the extractor does
//      not recognise: `t("...")` and `text("...")`. The shared packages in
//      ../../packages translate through a host-supplied `t` (webview-shell
//      wraps it as `text`), and the sidebar shell in ./src aliases
//      vscode.l10n.t as `t`.
//
// The extractor's strings come first in its order, then the aliased ones in
// file order; a string already present is not repeated.

const { execFileSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PACKAGES = path.join(ROOT, "..", "..", "packages");
const OUT_FILE = path.join(ROOT, "l10n", "bundle.l10n.json");

/** Strings from vscode.l10n.t in ./src, through the official extractor. */
function extensionStrings() {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "commits-l10n-"));
  try {
    execFileSync(
      process.execPath,
      [require.resolve("@vscode/l10n-dev/dist/cli.js"), "export", "--outDir", outDir, "./src"],
      { cwd: ROOT, stdio: "ignore" }
    );
    return Object.keys(JSON.parse(fs.readFileSync(path.join(outDir, "bundle.l10n.json"), "utf8")));
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
}

/** TypeScript sources under a folder, tests excluded, in a stable order. */
function sources(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return entry.name === "node_modules" ? [] : sources(full);
      }
      return entry.name.endsWith(".ts") && !/\.(test|d)\.ts$/.test(entry.name) ? [full] : [];
    });
}

/** Double-quoted string literals passed straight to t(...) or text(...). */
function aliasStrings() {
  const call = /(?<![\w.$])(?:t|text)\(\s*("(?:[^"\\\n]|\\.)*")\s*[,)]/g;
  const folders = [
    path.join(ROOT, "src"),
    ...fs.readdirSync(PACKAGES).map((name) => path.join(PACKAGES, name, "src"))
  ];
  return folders
    .filter((folder) => fs.existsSync(folder))
    .flatMap(sources)
    .flatMap((file) =>
      [...fs.readFileSync(file, "utf8").matchAll(call)].map((match) => JSON.parse(match[1]))
    );
}

const bundle = {};
for (const message of [...extensionStrings(), ...aliasStrings()]) {
  bundle[message] ??= message;
}
fs.writeFileSync(OUT_FILE, JSON.stringify(bundle, null, 2) + "\n");
console.log(`Wrote ${Object.keys(bundle).length} strings to ${path.relative(ROOT, OUT_FILE)}`);
