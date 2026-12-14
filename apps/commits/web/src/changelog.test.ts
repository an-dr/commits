import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { parseChangelog, renderChangelogInline } from "./changelog";

describe("parseChangelog", () => {
  it("parses Keep a Changelog releases, categories, and omits empty Unreleased", () => {
    const sample = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "## [2.4.0] - 2026-12-14",
      "",
      "### Added",
      "",
      "- Added **Reviews** with `experimental.reviews`.",
      "",
      "### Fixed",
      "",
      "- Fixed hover state.",
      "",
      "[2.4.0]: https://github.com/an-dr/commits/compare/v2.3.0...v2.4.0",
    ].join("\n");

    const releases = parseChangelog(sample);
    expect(releases).toHaveLength(1);
    expect(releases[0]).toEqual({
      version: "2.4.0",
      date: "2026-12-14",
      isUnreleased: false,
      sections: [
        { kind: "Added", items: ["Added **Reviews** with `experimental.reviews`."] },
        { kind: "Fixed", items: ["Fixed hover state."] },
      ],
    });
  });

  it("includes Unreleased when it has entries", () => {
    const sample = [
      "## [Unreleased]",
      "",
      "### Changed",
      "",
      "- Unified tab bars.",
    ].join("\n");

    const releases = parseChangelog(sample);
    expect(releases).toHaveLength(1);
    expect(releases[0].isUnreleased).toBe(true);
    expect(releases[0].sections[0].items).toEqual(["Unified tab bars."]);
  });

  it("parses the repository's own CHANGELOG.md cleanly", () => {
    const raw = readFileSync(new URL("../../../../CHANGELOG.md", import.meta.url), "utf8");
    const releases = parseChangelog(raw);
    expect(releases.length).toBeGreaterThan(5);
    expect(releases.some((r) => r.version === "2.4.0")).toBe(true);
    expect(releases.every((r) => r.sections.length > 0)).toBe(true);
  });
});

describe("renderChangelogInline", () => {
  it("renders inline code, bold, and safe external links while escaping HTML", () => {
    const rendered = renderChangelogInline(
      "Use `commits --version` for **bold** <script> & [docs](https://example.com/a) or [local](docs/x.md)",
    );
    expect(rendered).toContain("<code>commits --version</code>");
    expect(rendered).toContain("<strong>bold</strong>");
    expect(rendered).toContain("&lt;script&gt;");
    expect(rendered).toContain('<a href="https://example.com/a" class="standaloneChangelogLink">docs</a>');
    expect(rendered).toContain("or local");
    expect(rendered).not.toContain('href="docs/x.md"');
  });
});
