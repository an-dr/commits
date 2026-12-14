import { describe, expect, it } from "vitest";

import {
  getCommandId,
  getConfigKey,
  getSettingNamespace,
  getVersionedStateKey,
  getVirtualDocumentScheme
} from "@/constant/const";

describe("extension identity", () => {
  it("uses the commits identity for commands, settings, and documents", () => {
    expect(getCommandId("view")).toBe("commits.view");
    expect(getConfigKey("graphStyle")).toBe("commits.graphStyle");
    expect(getVirtualDocumentScheme()).toBe("commits");
  });

  it("puts VS Code-only settings under commits.vsc", () => {
    expect(getConfigKey("statusBarIconOnly")).toBe("commits.vsc.statusBarIconOnly");
    expect(getSettingNamespace("blame.delayBlame")).toBe("commits.vsc");
    expect(getSettingNamespace("repository.commits.fetchAvatars")).toBe("commits");
  });

  it("keeps workspace state under versioned keys", () => {
    expect(getVersionedStateKey("repoStates")).toBe("v2.repoStates");
    expect(getVersionedStateKey("lastActiveRepo")).toBe("v2.lastActiveRepo");
  });
});
