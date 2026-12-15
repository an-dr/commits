import type { GitCommitNode } from "@an-dr/commits-core-protocol/git";
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";
import { setLocalizedStrings } from "@an-dr/commits-core-ui-widgets/strings";
import { ELLIPSIS } from "@an-dr/commits-core-ui-widgets/utils/git";
import type { ContextMenuElement } from "@an-dr/commits-core-ui-widgets/webviewTypes";
import { beforeAll, describe, expect, it } from "vitest";

import { CommitMenu } from "./commitMenu";
import { RefMenus } from "./refMenus";

/** Every string is its own key, so a menu reads as the list of entries it offers. */
beforeAll(() => {
  setLocalizedStrings(new Proxy({}, { get: (_, key) => String(key) }) as LocalizedStrings);
});

const titles = (menu: ContextMenuElement[]) => menu.map((item) => (item === null ? "-" : item.title.replace(ELLIPSIS, "")));

const refMenus = new RefMenus({
  repo: () => "/repo",
  commitHead: () => null,
  remoteInfo: () => ({ remotes: {}, defaultRemote: null }) as never,
  branchFolders: { hasLocalFolders: () => false, expandLocalFolders: () => {}, collapseLocalFolders: () => {} },
  branchReviewItems: () => [{ title: "review", onClick: () => {} }]
});

describe("RefMenus.branchMenu", () => {
  it("offers nothing on the checked-out branch that would delete or merge it", () => {
    const menu = titles(refMenus.branchMenu({ name: "main", remote: false, current: true }, null));
    expect(menu).toContain("renameBranch");
    expect(menu).toContain("review");
    expect(menu).not.toContain("checkoutBranch");
    expect(menu).not.toContain("deleteBranch");
    expect(menu).not.toContain("merge");
    expect(menu.at(-1)).toBe("copyBranchName");
  });

  it("offers checkout, delete and merge on another local branch", () => {
    const menu = titles(refMenus.branchMenu({ name: "feature", remote: false, current: false }, null));
    expect(menu[0]).toBe("checkoutBranch");
    expect(menu).toContain("deleteBranch");
    expect(menu).toContain("merge");
  });

  it("offers pull and remote delete, not rename, on a remote-tracking branch", () => {
    const menu = titles(refMenus.branchMenu({ name: "origin/feature", remote: true, current: false }, null));
    expect(menu).toEqual(["checkoutBranch", "merge", "pullIntoCurrentBranch", "deleteRemoteBranch", "-", "copyBranchName"]);
  });
});

describe("CommitMenu", () => {
  it("lists the commit actions with the review entries before the copy", () => {
    const menu = new CommitMenu({
      repo: () => "/repo",
      commit: () => ({ parentHashes: ["p"] }) as GitCommitNode,
      reviewItems: () => [{ title: "review", onClick: () => {} }]
    });
    expect(titles(menu.items("abc", {} as HTMLElement))).toEqual([
      "addTag",
      "createBranch",
      "-",
      "checkout",
      "cherryPick",
      "revert",
      "-",
      "merge",
      "reset",
      "review",
      "-",
      "copyCommitHash"
    ]);
  });
});
