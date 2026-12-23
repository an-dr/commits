import * as fs from "node:fs/promises";
import * as path from "node:path";

/**
 * File access for the shared core, the same as in the desktop app
 * (`crates/os/src/repository_files.rs`). Paths are relative to a repository, and
 * one that leads out of it, by `..` or through a link, is refused.
 */

/** The text, or `null` when there is no such file or it is larger than `maxBytes`. */
export async function readRepositoryFile(
  repo: string,
  file: string,
  maxBytes: number | null
): Promise<string | null> {
  try {
    const target = await fs.realpath(path.resolve(repo, file));
    if (!isInside(await fs.realpath(repo), target)) {
      return null;
    }
    const { size } = await fs.stat(target);
    return maxBytes !== null && size > maxBytes ? null : await fs.readFile(target, "utf8");
  } catch {
    return null;
  }
}

/** The names in a folder, none when there is no such folder. */
export async function listRepositoryFolder(repo: string, folder: string): Promise<string[]> {
  const target = await inside(repo, folder, path.resolve(repo, folder));
  return fs.readdir(target).catch((error: unknown) => {
    if (isMissing(error)) {
      return [];
    }
    throw error;
  });
}

/** Replaces the file in one step, so a crash never leaves half of it. */
export async function writeRepositoryFile(repo: string, file: string, text: string): Promise<void> {
  const target = await inside(repo, file);
  const temporary = `${target}.tmp-write`;
  await fs.mkdir(path.dirname(target), { recursive: true });
  try {
    await fs.writeFile(temporary, text, { encoding: "utf8", flush: true });
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}

/** Moves a file, but never over another one. */
export async function moveRepositoryFile(repo: string, from: string, to: string): Promise<void> {
  const [source, target] = [await inside(repo, from), await inside(repo, to)];
  if ((await fs.lstat(target).catch(() => null)) !== null) {
    throw new Error(`Unable to move ${from}: ${to} is already there`);
  }
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.rename(source, target);
}

/** Deletes a file or an empty folder. A link is deleted, not what it leads to. */
export async function deleteFromRepository(repo: string, file: string): Promise<void> {
  const target = await inside(repo, file);
  try {
    const isFolder = (await fs.lstat(target)).isDirectory();
    await (isFolder ? fs.rmdir(target) : fs.unlink(target));
  } catch (error) {
    if (!isMissing(error)) {
      throw error;
    }
  }
}

/**
 * Where `file` is, when `folder`, which is what it is in, is in the repository.
 * This creates nothing: when `folder` does not exist yet, the nearest one above
 * it that does is checked, because the caller would create the rest inside that.
 */
async function inside(
  repo: string,
  file: string,
  folder = path.dirname(path.resolve(repo, file))
): Promise<string> {
  const target = path.resolve(repo, file);
  const root = await fs.realpath(repo);
  if (isInside(path.resolve(repo), target) && isInside(root, await realFolder(folder))) {
    return target;
  }
  throw new Error(`${file} leads out of the repository`);
}

/** The folder without links, or the last one above it that exists. */
async function realFolder(folder: string): Promise<string> {
  const real = await fs.realpath(folder).catch(() => null);
  const above = path.dirname(folder);
  return real ?? (above === folder ? folder : realFolder(above));
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

const isMissing = (error: unknown): boolean =>
  error instanceof Error && "code" in error && error.code === "ENOENT";
