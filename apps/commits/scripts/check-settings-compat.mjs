import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";

const extensionDirectory = process.argv[2] ?? "apps/vscode";

const manifest = JSON.parse(await readFile(path.join(extensionDirectory, "package.json"), "utf8"));
const declared = manifest?.contributes?.configuration?.properties;
if (typeof declared !== "object" || declared === null) {
  throw new Error("extension package.json has no contributes.configuration.properties");
}
// The desktop app keeps its hour cycle in its own settings (app.timeFormat),
// so the extension's commits.timeFormat is not in the list.
const EXTENSION_ONLY_KEYS = new Set(["commits.timeFormat"]);
const properties = Object.fromEntries(Object.entries(declared).filter(([key]) => !EXTENSION_ONLY_KEYS.has(key)));

// The list itself: Rust and TypeScript both read this file, so the manifest is
// the only copy left to compare.
const list = JSON.parse(await readFile("packages/core-protocol/src/settings.json", "utf8")).core;
const catalog = list.map((setting) => ({
  ...setting,
  key: `commits.${setting.vscodeOnly ? "vsc." : ""}${setting.name}`,
}));
const failures = [];

if (catalog.length !== Object.keys(properties).length) {
  failures.push(`setting count differs: settings.json ${catalog.length}, extension ${Object.keys(properties).length}`);
}
for (const definition of catalog) {
  const property = properties[definition.key];
  if (property === undefined) {
    failures.push(`${definition.key}: missing from extension`);
    continue;
  }
  const expectedKind = property.type === "array" ? "colours"
    : property.type === "object" ? "columns"
      : property.type;
  if (definition.kind !== expectedKind) failures.push(`${definition.key}: kind differs`);
  if (JSON.stringify(definition.default) !== JSON.stringify(property.default)) {
    failures.push(`${definition.key}: default differs`);
  }
  if (JSON.stringify(definition.options) !== JSON.stringify(property.enum)) {
    failures.push(`${definition.key}: enum differs`);
  }
  const whole = definition.minimum === undefined ? undefined : 1;
  if (definition.minimum !== property.minimum || whole !== property.multipleOf) {
    failures.push(`${definition.key}: minimum differs`);
  }
}
for (const name of Object.keys(properties)) {
  if (!catalog.some((definition) => definition.key === name)) failures.push(`${name}: missing from settings.json`);
}

const colours = properties["commits.graphColours"];
const colourPattern = "^\\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgb[a]?\\s*\\(\\d{1,3},\\s*\\d{1,3},\\s*\\d{1,3}\\))\\s*$";
if (colours?.items?.type !== "string" || colours.items.pattern !== colourPattern) {
  failures.push("graphColours: item schema differs");
}

const columns = properties["commits.repository.commits.columnVisibility"];
const columnNames = Object.keys(columns?.properties ?? {}).sort();
const booleanColumns = columnNames.every((name) => columns.properties[name]?.type === "boolean");
if (JSON.stringify(columnNames) !== JSON.stringify(["Committed", "Diff", "ID"])
  || !booleanColumns || columns?.additionalProperties !== false) {
  failures.push("repository.commits.columnVisibility: property schema differs");
}

if (failures.length > 0) throw new Error(`settings catalogs differ:\n${failures.join("\n")}`);
console.log(`Settings catalog matches ${catalog.length} declarations in ${pathToFileURL(extensionDirectory)}.`);
