import { beforeAll, describe, expect, it } from "vitest";
import { createLocalizedStrings } from "@an-dr/commits-webview-shell/l10n";
import { NO_REMOTE_INFO, type BranchPanelRenderModel } from "@an-dr/commits-core-ui-widgets/branchPanel";
import { renderBranchPanel } from "@an-dr/commits-core-ui-widgets/branchPanelRender";
import { toolbarIcons } from "@an-dr/commits-core-ui-widgets/utils/icons";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";

/** The panel reads its strings from the page global the host installs. */
beforeAll(() => {
  setLocalizedStrings(createLocalizedStrings((text) => text));
});

describe("renderBranchPanel", () => {
  it("names HEAD and the revision it resolves to above the branches", () => {
    const html = render({ head: { branch: "main", hash: "562d6b81cafe0000" } });

    expect(html).toContain(">HEAD<");
    expect(html).toContain("(562d6b81)");
    // The row precedes the sections, as a Git client's panel shows it.
    expect(html.indexOf("branchPanelHeadRow")).toBeLessThan(html.indexOf("Local Branches"));
  });

  it("selects the current branch from the HEAD row", () => {
    const html = render({ head: { branch: "main", hash: "562d6b81" } });

    expect(html).toMatch(/branchPanelHeadRow" data-value="main"/);
  });

  it("reports a detached HEAD without offering a branch to select", () => {
    const html = render({
      head: { branch: null, hash: "562d6b81" },
      options: [{ name: "main", value: "main", selected: false, current: false }],
    });

    expect(html).toContain("(562d6b81)");
    expect(html).not.toMatch(/branchPanelHeadRow" data-value/);
  });

  it("omits the HEAD row while a filter narrows the panel to refs", () => {
    const html = render({ head: { branch: "main", hash: "562d6b81" }, filter: "dev" });

    expect(html).not.toContain("branchPanelHeadRow");
  });

  it("puts local branches under one header with no count", () => {
    const html = render({
      options: [
        { name: "main", value: "main", selected: false, current: true },
        { name: "fix/one", value: "fix/one", selected: false, current: false },
        { name: "fix/two", value: "fix/two", selected: false, current: false },
      ],
    });

    expect(html).toContain('<span class="branchPanelSectionName">Local Branches</span>');
    expect(html).not.toContain("(3)");
  });

  it("wraps each section in a card of its own", () => {
    const html = render({
      options: [
        { name: "main", value: "main", selected: false, current: true },
        { name: "v1.0", value: "tags/v1.0", selected: false, current: false },
      ],
    });

    expect(html.match(/class="branchPanelCard"/g)?.length).toBe(3);
  });

  it("gives each remote its own section named after the remote", () => {
    const html = render({
      options: [
        { name: "main", value: "main", selected: false, current: true },
        { name: "origin/main", value: "remotes/origin/main", selected: false, current: false },
        { name: "origin/fix/one", value: "remotes/origin/fix/one", selected: false, current: false },
        { name: "upstream/main", value: "remotes/upstream/main", selected: false, current: false },
      ],
    });

    expect(html).toContain('<span class="branchPanelSectionName">origin</span>');
    expect(html).toContain('<span class="branchPanelSectionName">upstream</span>');
    // The remote name lives in the header, so its refs are not repeated under
    // it, but the row still reports the whole ref it stands for.
    expect(html).not.toContain(">origin/<");
    // Slashes arrive HTML-escaped, as every attribute the panel writes does.
    expect(html).toContain('title="origin&#x2F;fix&#x2F;one"');
  });

  it("draws folders as disclosure rows without a trailing separator", () => {
    const html = render({
      options: [
        { name: "fix/one", value: "fix/one", selected: false, current: false },
        { name: "fix/two", value: "fix/two", selected: false, current: false },
      ],
    });

    expect(html).toContain("branchPanelTwisty");
    expect(html).toContain(">fix<");
    expect(html).not.toContain(">fix/<");
  });

  it("collapses a folder the user closed", () => {
    const html = render({
      options: [{ name: "fix/one", value: "fix/one", selected: false, current: false }],
      collapsedFolders: new Set(["local/fix"]),
    });

    expect(html).toContain(toolbarIcons.chevronRight);
    expect(html).not.toContain(">one<");
  });

  it("marks the checked-out branch and mirrors its selection onto the HEAD row", () => {
    const html = render({
      head: { branch: "main", hash: "562d6b81" },
      options: [
        { name: "main", value: "main", selected: true, current: true },
        { name: "dev", value: "dev", selected: false, current: false },
      ],
    });

    expect(html).toContain("branchPanelCurrentMarker");
    // The branch row, the HEAD row, and the Default Branch shortcut are all checked.
    expect(html.match(/branchPanelCheck">✓/g)).toHaveLength(3);
  });

  it("names the remote a branch tracks, and the whole upstream when the names differ", () => {
    const html = render({
      options: [
        { name: "main", value: "main", selected: false, current: true },
        { name: "work", value: "work", selected: false, current: false },
        { name: "local-only", value: "local-only", selected: false, current: false },
      ],
      remoteInfo: {
        upstreams: { main: "origin/main", work: "origin/other" },
        remotes: {},
        defaultRemote: null,
      },
    });

    expect(html).toContain("= origin<");
    expect(html).toContain("= origin&#x2F;other<");
    // The panel may hide a label that does not fit, so the tooltip carries it.
    expect(html).toContain('title="main = origin"');
    expect(html.match(/branchPanelTracking/g)).toHaveLength(2);
  });

  it("shows a remote's fetch URL beside its header", () => {
    const html = render({
      options: [{ name: "origin/main", value: "remotes/origin/main", selected: false, current: false }],
      remoteInfo: { upstreams: {}, remotes: { origin: "https://github.com/an-dr/commits" }, defaultRemote: null },
    });

    expect(html).toContain('<span class="branchPanelSectionName">origin</span>');
    expect(html).toContain("https:&#x2F;&#x2F;github.com&#x2F;an-dr&#x2F;commits");
    // The name stays whole in its own span; only the URL beside it may shrink.
  });

  it("marks the section header of the default push remote", () => {
    const html = render({
      options: [
        { name: "origin/main", value: "remotes/origin/main", selected: false, current: false },
        { name: "upstream/main", value: "remotes/upstream/main", selected: false, current: false },
      ],
      remoteInfo: { upstreams: {}, remotes: {}, defaultRemote: "upstream" },
    });

    expect(html).toContain('<span class="branchPanelSectionName">origin</span>');
    expect(html).toContain('<span class="branchPanelSectionName">upstream<span class="branchPanelDefaultRemote"');
  });

  it("renders without tracking data, which is what a host that sends none gets", () => {
    const html = render({ options: [{ name: "main", value: "main", selected: false, current: true }] });

    expect(html).toContain('<span class="branchPanelSectionName">Local Branches</span>');
    expect(html).not.toContain("branchPanelTracking");
  });

  it("reports no matching branches when the filter excludes every ref", () => {
    const html = render({ filter: "nothing-matches" });

    expect(html).toContain("No matching branches");
  });
});

describe("foldable sections", () => {
  const withTags = {
    options: [
      { name: "main", value: "main", selected: false, current: true },
      { name: "v1.0.0", value: "tags/v1.0.0", selected: false, current: false },
    ],
  };

  it("gives every section a twisty of its own", () => {
    const html = render(withTags);

    expect([...html.matchAll(/branchPanelSectionHeader branchPanelFolder/g)].length).toBe(2);
    expect(html).toContain('data-folder="local"');
    expect(html).toContain('data-folder="tags"');
  });

  it("lists tags in their own section", () => {
    const html = render(withTags);

    expect(html).toContain('<span class="branchPanelSectionName">Tags</span>');
    expect(html).toContain(">v1.0.0<");
  });

  it("hides a collapsed section's refs but keeps its header", () => {
    const html = render({ ...withTags, collapsedFolders: new Set(["tags"]) });

    expect(html).toContain('data-folder="tags"');
    expect(html).toContain('<span class="branchPanelSectionName">Tags</span>');
    expect(html).not.toContain(">v1.0.0<");
    // Folding one section leaves the others alone.
    expect(html).toContain(">main<");
  });

  it("marks a collapsed section closed and an open one open", () => {
    const collapsed = render({ ...withTags, collapsedFolders: new Set(["tags"]) });

    const tagsHeader = collapsed.slice(collapsed.indexOf('data-folder="tags"'));
    expect(tagsHeader).toContain(toolbarIcons.chevronRight);
    expect(render(withTags).slice(render(withTags).indexOf('data-folder="tags"'))).toContain(
      toolbarIcons.chevronDown
    );
  });
});

function render(overrides: Partial<BranchPanelRenderModel> = {}): string {
  return renderBranchPanel({
    options: [{ name: "main", value: "main", selected: false, current: true }],
    head: { branch: null, hash: null },
    remoteInfo: NO_REMOTE_INFO,
    filter: "",
    collapsedFolders: new Set(),
    groupsFirst: true,
    flattenSingleChildGroups: false,
    ...overrides,
  });
}
