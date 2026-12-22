import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  deleteFromRepository,
  listRepositoryFolder,
  moveRepositoryFile,
  readRepositoryFile,
  writeRepositoryFile
} from "@an-dr/commits-core-backend/repositoryFiles";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** The desktop app has the same tests, in `crates/os/src/repository_files.rs`. */
describe("repositoryFiles", () => {
  let folder = "";
  let repo = "";

  beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "commits-files-"));
    repo = path.join(folder, "repo");
    fs.mkdirSync(repo);
    fs.writeFileSync(path.join(folder, "outside.txt"), "secret");
  });
  afterEach(() => fs.rmSync(folder, { recursive: true, force: true }));

  it("reads text up to a limit", async () => {
    fs.writeFileSync(path.join(repo, "latin.txt"), Buffer.from("caf\xe9", "latin1"));
    expect(await readRepositoryFile(repo, "latin.txt", 4)).toBe("caf\ufffd");
    expect(await readRepositoryFile(repo, "latin.txt", null)).toBe("caf\ufffd");
    expect(await readRepositoryFile(repo, "latin.txt", 3)).toBeNull();
    expect(await readRepositoryFile(repo, "missing.txt", null)).toBeNull();
    expect(await readRepositoryFile(repo, ".", null)).toBeNull();
  });

  it("writes, moves, lists, and deletes", async () => {
    expect(await listRepositoryFolder(repo, "a/b")).toEqual([]);
    await writeRepositoryFile(repo, "a/b/one.txt", "1");
    await writeRepositoryFile(repo, "a/b/one.txt", "2");
    expect(await listRepositoryFolder(repo, "a/b")).toEqual(["one.txt"]);

    await moveRepositoryFile(repo, "a/b/one.txt", "c/two.txt");
    await writeRepositoryFile(repo, "a/b/one.txt", "3");
    await expect(moveRepositoryFile(repo, "a/b/one.txt", "c/two.txt")).rejects.toThrow(
      "already there"
    );
    expect(await readRepositoryFile(repo, "c/two.txt", null)).toBe("2");

    await expect(deleteFromRepository(repo, "a/b")).rejects.toThrow();
    await deleteFromRepository(repo, "a/b/one.txt");
    await deleteFromRepository(repo, "a/b");
    await deleteFromRepository(repo, "a/b");
    expect(await listRepositoryFolder(repo, "a")).toEqual([]);
  });

  it("keeps the file when a write fails, and leaves no other", async () => {
    fs.mkdirSync(path.join(repo, "a/taken"), { recursive: true });
    await expect(writeRepositoryFile(repo, "a/taken", "text")).rejects.toThrow();
    expect(await listRepositoryFolder(repo, "a")).toEqual(["taken"]);
  });

  it("refuses every path that leads out", async () => {
    fs.symlinkSync(folder, path.join(repo, "link"), "junction");
    fs.writeFileSync(path.join(repo, "mine.txt"), "mine");
    const paths = ["../outside.txt", path.join(folder, "outside.txt"), "link/outside.txt"];
    await Promise.all(
      paths.flatMap((file) => [
        expect(readRepositoryFile(repo, file, null)).resolves.toBeNull(),
        expect(writeRepositoryFile(repo, file, "x")).rejects.toThrow("leads out"),
        expect(deleteFromRepository(repo, file)).rejects.toThrow("leads out"),
        expect(moveRepositoryFile(repo, file, "stolen.txt")).rejects.toThrow("leads out"),
        expect(moveRepositoryFile(repo, "mine.txt", `${file}.new`)).rejects.toThrow("leads out")
      ])
    );
    await expect(listRepositoryFolder(repo, "link")).rejects.toThrow("leads out");
    await expect(listRepositoryFolder(repo, "..")).rejects.toThrow("leads out");
    expect(fs.readFileSync(path.join(folder, "outside.txt"), "utf8")).toBe("secret");
  });
});
