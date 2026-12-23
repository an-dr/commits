import { describe, expect, it } from "vitest";

import { getPathFromStr } from "@/lib/path";

describe("path utilities", () => {
  it("normalises Windows separators without changing forward-slash paths", () => {
    expect(getPathFromStr("C:\\work/mixed\\file.ts")).toBe("C:/work/mixed/file.ts");
    expect(getPathFromStr("/workspace/file.ts")).toBe("/workspace/file.ts");
    expect(getPathFromStr("")).toBe("");
  });
});
