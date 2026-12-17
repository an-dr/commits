/**
 * The VS Code side of the review store; the desktop host implements the same
 * contract in Rust (`apps/commits/host/src/backend/review_store.rs`). Files are
 * opaque text here and parsed by the page (ADR-019).
 */
import { access, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import * as path from "node:path";
import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import type { StoredReviewFile } from "@an-dr/commits-core-protocol/review";

type Request =
  | { op: "list" }
  | { op: "write"; id: string; content: string }
  | { op: "delete"; id: string }
  | { op: "export"; fileName: string; content: string };

/** Everything Commits keeps in a repository, ignored by Git (ADR-021). */
const FOLDER = ".commits";
/** Where Commits up to 2.6 kept the same files. */
const OLD_FOLDER = ".tmp-code-review";
const REVIEW_DIR = ".commits/reviews";
const EXPORT_DIR = ".commits/exports";
const AGENT_TODO_FILE = "tmp-code-review-latest.md";
/** The page's guide for agents, kept next to the reviews it explains. */
const AGENT_GUIDE_FILE = "AGENTS.md";
const SAFE_NAME = /^[A-Za-z0-9_-]{1,128}$/;

export async function reviewStore(
  repo: string,
  requestId: number,
  request: Request
): Promise<QueryResult<"reviewStore">> {
  const answer = { requestId, op: request.op };
  try {
    await moveOldFolder(repo);
    switch (request.op) {
      case "list":
        return { ...answer, files: await list(repo), error: null };
      case "write":
        assertSafe(request.id);
        await atomicWrite(path.join(await ensureDir(repo, REVIEW_DIR), request.id + ".json"), request.content);
        return { ...answer, error: null };
      case "delete":
        assertSafe(request.id);
        await rm(path.join(repo, REVIEW_DIR, request.id + ".json"), { force: true });
        return { ...answer, error: null };
      case "export": {
        let target: string;
        if (request.fileName === AGENT_TODO_FILE) {
          target = path.join(repo, AGENT_TODO_FILE);
        } else if (request.fileName === AGENT_GUIDE_FILE) {
          target = path.join(await ensureDir(repo, FOLDER), AGENT_GUIDE_FILE);
        } else {
          const stem = request.fileName.replace(/\.md$/, "");
          assertSafe(stem);
          target = path.join(await ensureDir(repo, EXPORT_DIR), stem + ".md");
        }
        await atomicWrite(target, request.content);
        return { ...answer, path: target, error: null };
      }
    }
  } catch (error) {
    return { ...answer, error: error instanceof Error ? error.message : String(error) };
  }
}

async function list(repo: string): Promise<StoredReviewFile[]> {
  let names: string[];
  try {
    names = await readdir(path.join(repo, REVIEW_DIR));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  const files: StoredReviewFile[] = [];
  for (const name of names.sort()) {
    const id = name.replace(/\.json$/, "");
    if (id === name || !SAFE_NAME.test(id)) continue;
    files.push({ id, content: await readFile(path.join(repo, REVIEW_DIR, name), "utf8") });
  }
  return files;
}

function assertSafe(name: string): void {
  if (!SAFE_NAME.test(name)) throw new Error(`'${name}' is not a valid review file name.`);
}

/** Creates the folder, with a `.gitignore` of `*` in `.commits` so nothing in it is committed. */
async function ensureDir(repo: string, relative: string): Promise<string> {
  const dir = path.join(repo, relative);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(repo, FOLDER, ".gitignore"), "*\n", { flag: "wx" }).catch((error) => {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  });
  return dir;
}

/**
 * Moves what an older Commits left, file by file. A file that is already in the
 * new place, or that cannot be moved, stays where it was: a review is never
 * overwritten or lost.
 */
async function moveOldFolder(repo: string): Promise<void> {
  const old = path.join(repo, OLD_FOLDER);
  if (!(await exists(old))) return;
  for (const relative of ["reviews", "exports"]) {
    const names = await readdir(path.join(old, relative)).catch(() => [] as string[]);
    for (const name of names) {
      const target = path.join(await ensureDir(repo, `${FOLDER}/${relative}`), name);
      if (!(await exists(target))) await rename(path.join(old, relative, name), target).catch(() => undefined);
    }
    // Fails while something is left in it.
    await rmdir(path.join(old, relative)).catch(() => undefined);
  }
  const guide = path.join(repo, FOLDER, AGENT_GUIDE_FILE);
  if (!(await exists(guide))) await rename(path.join(old, AGENT_GUIDE_FILE), guide).catch(() => undefined);
  const left = await readdir(old).catch(() => [OLD_FOLDER]);
  if (left.every((name) => name === ".gitignore" || name === AGENT_GUIDE_FILE)) {
    await rm(old, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function exists(target: string): Promise<boolean> {
  return access(target).then(
    () => true,
    () => false
  );
}

async function atomicWrite(target: string, content: string): Promise<void> {
  const temporary = target + ".tmp-write";
  try {
    await writeFile(temporary, content, "utf8");
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
