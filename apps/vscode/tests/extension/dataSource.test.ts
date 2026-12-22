import { describe, expect, it, vi } from "vitest";

import { DataSource } from "@/dataSource";

function createSubject(git: Record<string, unknown>) {
  return new DataSource(
    () => "git-custom",
    () => git as never
  );
}

describe("DataSource", () => {
  it("uses explicit archive arguments without invoking a shell", async () => {
    const raw = vi.fn().mockResolvedValue("");
    const subject = createSubject({ raw });

    await subject.archive("C:/repo", "main", "C:/out/repo.zip", "zip");

    expect(raw).toHaveBeenCalledWith([
      "archive",
      "--format=zip",
      "--output=C:/out/repo.zip",
      "main"
    ]);
  });
});
