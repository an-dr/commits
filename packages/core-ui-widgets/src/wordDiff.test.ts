import { describe, expect, it } from "vitest";

import { markRanges, wordChanges } from "./wordDiff";

describe("wordChanges", () => {
  it("marks the words that differ on each side", () => {
    expect(wordChanges("const limit = options.limit || 50;", "const limit = options.limit ?? 50;")).toEqual({
      old: [{ start: 28, end: 30 }],
      new: [{ start: 28, end: 30 }]
    });
  });

  it("joins changed words separated only by whitespace", () => {
    expect(wordChanges("call(a b, x)", "call(c d, x)")).toEqual({ old: [{ start: 5, end: 8 }], new: [{ start: 5, end: 8 }] });
  });

  it("leaves a side without ranges when only the other side gained words", () => {
    expect(wordChanges("return value;", "return value + 1;")).toEqual({ old: [], new: [{ start: 12, end: 16 }] });
  });

  it("does not mark lines that share too little", () => {
    expect(wordChanges("import os", "fn main() {}")).toBeNull();
  });

  it("does not mark identical lines or very long ones", () => {
    expect(wordChanges("same", "same")).toBeNull();
    const long = Array.from({ length: 500 }, (_, i) => `w${i}`).join(" ");
    expect(wordChanges(long, long + " x")).toBeNull();
  });
});

describe("markRanges", () => {
  it("wraps plain text", () => {
    expect(markRanges("a || b", [{ start: 2, end: 4 }])).toBe('a <span class="diffWord">||</span> b');
  });

  it("closes the mark at each tag and counts an entity as one character", () => {
    const html = '<span class="tok">a&amp;b</span>c';
    expect(markRanges(html, [{ start: 1, end: 4 }])).toBe(
      '<span class="tok">a<span class="diffWord">&amp;b</span></span><span class="diffWord">c</span>'
    );
  });

  it("returns the markup unchanged without ranges", () => {
    expect(markRanges("<b>x</b>", [])).toBe("<b>x</b>");
  });
});
