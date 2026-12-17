import type { SimpleGit } from "simple-git";

import { parseRemotes } from "../parsers/gitOutputParsers";

/**
 * The tags on the remote that new tags are pushed to, each with that remote's
 * name, or `null` when there is no remote or it does not answer.
 */
export async function remoteTags(git: SimpleGit): Promise<{ [tag: string]: string } | null> {
  const read = (args: string[]) => git.raw(args).catch(() => null);
  const [remotes, pushDefault] = await Promise.all([
    read(["remote", "--verbose"]),
    // Unset exits 1, which `read` turns into "no value".
    read(["config", "--get", "remote.pushDefault"])
  ]);
  const names = Object.keys(parseRemotes(remotes ?? ""));
  const remote = [pushDefault?.trim(), "origin", names[0]].find(
    (name) => name !== undefined && names.includes(name)
  );
  if (remote === undefined) {
    return null;
  }
  const listing = await read(["ls-remote", "--tags", "--refs", remote]);
  if (listing === null) {
    return null;
  }
  const tags: { [tag: string]: string } = {};
  for (const [, tag] of listing.matchAll(/\trefs\/tags\/(.+?)\r?$/gm)) {
    tags[tag] = remote;
  }
  return tags;
}
