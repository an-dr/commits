import { describe, expect, it } from "vitest";

import { classifyDiffSize } from "./commitRows";

describe("classifyDiffSize", () => {
  it("maps changed line totals to S, M, L, and XL thresholds", () => {
    expect(classifyDiffSize(0)).toBeNull();
    expect(classifyDiffSize(-1)).toBeNull();
    expect(classifyDiffSize(1)).toBe("S");
    expect(classifyDiffSize(20)).toBe("S");
    expect(classifyDiffSize(21)).toBe("M");
    expect(classifyDiffSize(100)).toBe("M");
    expect(classifyDiffSize(101)).toBe("L");
    expect(classifyDiffSize(400)).toBe("L");
    expect(classifyDiffSize(401)).toBe("XL");
  });
});
