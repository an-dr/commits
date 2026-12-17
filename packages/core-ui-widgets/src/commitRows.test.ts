import { describe, expect, it } from "vitest";

import { classifyDiffSize } from "./commitRows";

describe("classifyDiffSize", () => {
  it("maps changed line totals to S, M, L, and XL thresholds", () => {
    expect(classifyDiffSize(0)).toBeNull();
    expect(classifyDiffSize(-1)).toBeNull();
    expect(classifyDiffSize(1)).toBe("S");
    expect(classifyDiffSize(100)).toBe("S");
    expect(classifyDiffSize(101)).toBe("M");
    expect(classifyDiffSize(400)).toBe("M");
    expect(classifyDiffSize(401)).toBe("L");
    expect(classifyDiffSize(1000)).toBe("L");
    expect(classifyDiffSize(1001)).toBe("XL");
  });

  it("uses the configured limits", () => {
    const limits = { smallToMedium: 5, mediumToLarge: 10, largeToXl: 50 };
    expect(classifyDiffSize(5, limits)).toBe("S");
    expect(classifyDiffSize(6, limits)).toBe("M");
    expect(classifyDiffSize(50, limits)).toBe("L");
    expect(classifyDiffSize(51, limits)).toBe("XL");
  });

  it("raises a limit set below the one before it", () => {
    const limits = { smallToMedium: 100, mediumToLarge: 10, largeToXl: 0 };
    expect(classifyDiffSize(100, limits)).toBe("S");
    expect(classifyDiffSize(101, limits)).toBe("XL");
  });
});
