import { describe, expect, it } from "vitest";

import { computeRowPitch } from "./rowPitch";

describe("computeRowPitch", () => {
  it("averages sub-pixel DPI-rounded row gaps instead of biasing to the minimum", () => {
    // True pitch 24.4px rounded to integer pixels: gaps alternate 24 and 25.
    const tops = Array.from({ length: 21 }, (_, i) => Math.round(i * 24.4));
    const pitch = computeRowPitch(tops);
    expect(pitch).not.toBeNull();
    expect(pitch!).toBeCloseTo(24.4, 1);
  });

  it("ignores an inflated gap from an expanded inline details row", () => {
    const tops = [0, 24, 48, 72, 272, 296, 320, 344];
    expect(computeRowPitch(tops)).toBe(24);
  });

  it("returns null when fewer than two valid rows are present", () => {
    expect(computeRowPitch([])).toBeNull();
    expect(computeRowPitch([10])).toBeNull();
  });
});
