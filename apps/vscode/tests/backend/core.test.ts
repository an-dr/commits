import {
  authorIdentityArgs,
  parseRemotes,
  parseWorkingTreeChanges
} from "@an-dr/commits-core-backend/core";
import { describe, expect, it } from "vitest";

describe("the shared core", () => {
  it("exchanges text that is not ASCII, in any length", () => {
    const url = `https://example.com/${"ж🙂".repeat(50_000)}`;
    expect(parseRemotes(`origin\t${url} (fetch)\n`)).toEqual({ origin: url });
    expect(authorIdentityArgs("Ада", "a@x.org", "local")[0]).toEqual([
      "config",
      "--local",
      "user.name",
      "Ада"
    ]);
  });

  it("says where in the core a call failed, and answers the next one", () => {
    const wrong = { status: 1 } as never;
    expect(() => parseWorkingTreeChanges(wrong)).toThrow(
      /parseWorkingTreeChanges: panicked at crates.core-wasm.src.lib\.rs:\d+:\d+/
    );
    expect(parseRemotes("")).toEqual({});
  });
});
