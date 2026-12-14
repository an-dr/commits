import { describe, expect, it } from "vitest";

import { renderTabBarHtml } from "./tabBar";

describe("renderTabBarHtml", () => {
  it("renders a role=tablist with icon, label, tooltip, and tab count on every tab", () => {
    const html = renderTabBarHtml({
      id: "filesPanelTabs",
      items: [
        { id: "files", icon: "<svg/>", label: "Files", active: true },
        { id: "details", icon: "<svg/>", label: "Details" }
      ]
    });

    expect(html).toContain('id="filesPanelTabs"');
    expect(html).toContain('class="uiTabs"');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('class="uiTab active" role="tab" aria-selected="true" data-tab="files" data-tabs="2" title="Files"');
    expect(html).toContain('class="uiTab" role="tab" aria-selected="false" data-tab="details" data-tabs="2" title="Details"');
    expect(html).toContain('<span class="uiTabIcon" aria-hidden="true"><svg/></span><span class="uiTabLabel">Files</span>');
  });

  it("renders non-zero counts and omits zero or null counts", () => {
    const html = renderTabBarHtml({
      className: "reviewTabs",
      items: [
        { id: "changes", icon: "<svg/>", label: "Changed files", count: 4, dataAction: "tab", active: true },
        { id: "all", icon: "<svg/>", label: "All files", count: null, dataAction: "tab" },
        { id: "comments", icon: "<svg/>", label: "Comments", count: 0, dataAction: "tab" }
      ]
    });

    expect(html).toContain('class="uiTabs reviewTabs"');
    expect(html).toContain('data-tabs="3" data-action="tab"');
    expect(html).toContain('<span class="uiTabCount">4</span>');
    expect(html.match(/uiTabCount/g)).toHaveLength(1);
  });
});
