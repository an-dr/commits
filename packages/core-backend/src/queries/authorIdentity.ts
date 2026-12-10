import type { QueryResult } from "@an-dr/commits-core-protocol/git";
import type { SimpleGit } from "simple-git";
import { parseAuthorIdentity } from "../parsers/gitOutputParsers";

/** The identity Git commits as in this repository, and where each part is set. */
export async function authorIdentity(git: SimpleGit): Promise<QueryResult<"authorIdentity">> {
  try {
    const out = await git.raw(["config", "--show-scope", "--get-regexp", "^user\\.(name|email)$"]);
    return { ...parseAuthorIdentity(out), error: null };
  } catch (e: unknown) {
    // Exit code 1 with no output means neither key is set, which is not an error.
    const message = e instanceof Error ? e.message : String(e);
    return { name: "", email: "", nameScope: null, emailScope: null, error: message.trim() === "" ? null : message };
  }
}
