import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("renderMarkdown", () => {
  it("escapes HTML everywhere, including inside markup", () => {
    expect(renderMarkdown("<img src=x onerror=alert(1)> **<b>**")).toBe(
      "<p>&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;</strong></p>"
    );
  });

  it("keeps line breaks inside a paragraph and splits on blank lines", () => {
    expect(renderMarkdown("Problem:\nit broke\n\nnext")).toBe("<p>Problem:<br>it broke</p><p>next</p>");
  });

  it("renders lists, headings, quotes, and fenced code", () => {
    expect(renderMarkdown("# Title\n- a\n- b `x*y`\n1. one\n> quoted\n```\n<a> *no*\n```")).toBe(
      "<h3>Title</h3><ul><li>a</li><li>b <code>x*y</code></li></ul><ol><li>one</li></ol>" +
        "<blockquote>quoted</blockquote><pre><code>&lt;a&gt; *no*</code></pre>"
    );
  });

  it("links only http(s) URLs and leaves snake_case words alone", () => {
    expect(renderMarkdown("[ok](https://x.y/a) [bad](javascript:alert(1)) snake_case_name *em*")).toBe(
      '<p><a href="https:&#x2F;&#x2F;x.y&#x2F;a" title="https:&#x2F;&#x2F;x.y&#x2F;a">ok</a> [bad](javascript:alert(1)) snake_case_name <em>em</em></p>'
    );
  });

  it("joins an indented continuation line to its list item", () => {
    expect(renderMarkdown("- first\n  continued")).toBe("<ul><li>first continued</li></ul>");
  });
});
