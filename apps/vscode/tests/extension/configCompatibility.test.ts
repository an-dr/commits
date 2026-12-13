import { beforeEach, describe, expect, it, vi } from "vitest";

const mock = vi.hoisted(() => {
  const explicit = new Map<string, unknown>();
  const resolved = new Map<string, unknown>();
  return {
    explicit,
    resolved,
    workspace: {
      getConfiguration: (section: string) => ({
        get: (setting: string, defaultValue: unknown) =>
          resolved.get(`${section}.${setting}`) ?? defaultValue,
        inspect: (setting: string) => {
          const configKey = `${section}.${setting}`;
          return explicit.has(configKey)
            ? { key: configKey, globalValue: explicit.get(configKey) }
            : undefined;
        }
      })
    }
  };
});

vi.mock("vscode", () => ({ workspace: mock.workspace }));

import { config } from "@/host/vscodeConfigPort";

describe("settings namespaces", () => {
  beforeEach(() => {
    mock.explicit.clear();
    mock.resolved.clear();
  });

  it("reads settings shared with the app under commits.", () => {
    mock.resolved.set("commits.fetchAvatars", true);
    mock.resolved.set("commits.graphStyle", "angular");

    expect(config.fetchAvatars()).toBe(true);
    expect(config.graphStyle()).toBe("angular");
  });

  it("reads VS Code-only settings under commits-vsc.", () => {
    mock.resolved.set("commits-vsc.statusBarIconOnly", false);
    mock.resolved.set("commits.statusBarIconOnly", true);

    expect(config.statusBarIconOnly()).toBe(false);
  });

  it("ignores the retired extension identities", () => {
    mock.resolved.set("an-dr-commits.repository.commits.fetchAvatars", false);
    mock.resolved.set("an-dr-com-mit-s.statusBarIconOnly", false);

    expect(config.fetchAvatars()).toBe(true);
    expect(config.statusBarIconOnly()).toBe(true);
  });
});
