import type { GitCommitNode, GitResetMode } from "@an-dr/commits-core-protocol/git";
import {
  showCheckboxDialog,
  showConfirmationDialog,
  showFormDialog,
  showRefInputDialog,
  showSelectDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";
import { abbrevCommit, ELLIPSIS } from "@an-dr/commits-core-ui-widgets/utils/git";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import type { ContextMenuElement } from "@an-dr/commits-core-ui-widgets/webviewTypes";

/** What the commit menu reads from the view that opens it. */
export interface CommitMenuContext {
  repo(): string | null;
  /** A loaded commit, or undefined when it is not in the loaded history. */
  commit(hash: string): GitCommitNode | undefined;
  /** The review entries the menu offers for this commit. */
  reviewItems(hash: string): ContextMenuElement[];
}

/**
 * The context menu of a commit row: tag, branch, checkout, cherry-pick,
 * revert, merge, reset, reviews, and copying the hash.
 */
export class CommitMenu {
  public constructor(private readonly context: CommitMenuContext) {}

  public items(hash: string, source: HTMLElement): ContextMenuElement[] {
    const repo = () => this.context.repo()!;
    const commitLabel = `<b><i>${abbrevCommit(hash)}</i></b>`;
    return [
      {
        title: l10n.addTag + ELLIPSIS,
        onClick: () =>
          showFormDialog(
            l10n.dialogAddTagTitle.replace("{0}", commitLabel),
            [
              { type: "text-ref", name: l10n.dialogAddTagName, default: "" },
              {
                type: "select",
                name: l10n.dialogAddTagType,
                default: "annotated",
                options: [
                  { name: l10n.dialogAddTagTypeAnnotated, value: "annotated" },
                  { name: l10n.dialogAddTagTypeLightweight, value: "lightweight" }
                ]
              },
              { type: "text", name: l10n.dialogAddTagMessage, default: "", placeholder: l10n.dialogAddTagOptional }
            ],
            l10n.dialogAddTagSubmit,
            (values) =>
              sendMessage({
                command: "addTag",
                repo: repo(),
                tagName: values[0],
                commitHash: hash,
                lightweight: values[1] === "lightweight",
                message: values[2],
                force: false
              }),
            source
          )
      },
      {
        title: l10n.createBranch + ELLIPSIS,
        onClick: () =>
          showRefInputDialog(
            l10n.dialogCreateBranchTitle.replace("{0}", commitLabel),
            "",
            l10n.dialogCreateBranchSubmit,
            (name) =>
              sendMessage({ command: "createBranch", repo: repo(), branchName: name, commitHash: hash, force: false }),
            source
          )
      },
      null,
      {
        title: l10n.checkout + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogCheckoutConfirm.replace("{0}", commitLabel),
            () => sendMessage({ command: "checkoutCommit", repo: repo(), commitHash: hash }),
            source
          )
      },
      {
        title: l10n.cherryPick + ELLIPSIS,
        onClick: () =>
          this.withParent(hash, l10n.dialogCherryPickConfirm, l10n.dialogYesCherryPick, source, (parentIndex) =>
            sendMessage({ command: "cherrypickCommit", repo: repo(), commitHash: hash, parentIndex })
          )
      },
      {
        title: l10n.revert + ELLIPSIS,
        onClick: () =>
          this.withParent(hash, l10n.dialogRevertConfirm, l10n.dialogYesRevert, source, (parentIndex) =>
            sendMessage({ command: "revertCommit", repo: repo(), commitHash: hash, parentIndex })
          )
      },
      null,
      {
        title: l10n.merge + ELLIPSIS,
        onClick: () =>
          showCheckboxDialog(
            l10n.dialogMergeConfirm.replace("{0}", commitLabel).replace("{1}", `<b>${l10n.labelCurrentBranch}</b>`),
            l10n.dialogMergeNoFastForward,
            true,
            l10n.dialogYesMerge,
            (createNewCommit) => sendMessage({ command: "mergeCommit", repo: repo(), commitHash: hash, createNewCommit }),
            null
          )
      },
      {
        title: l10n.reset + ELLIPSIS,
        onClick: () =>
          showSelectDialog(
            l10n.dialogResetConfirm.replace("{0}", `<b>${l10n.labelCurrentBranch}</b>`).replace("{1}", commitLabel),
            "mixed",
            [
              { name: l10n.dialogResetSoft, value: "soft" },
              { name: l10n.dialogResetMixed, value: "mixed" },
              { name: l10n.dialogResetHard, value: "hard" }
            ],
            l10n.dialogYesReset,
            (mode) =>
              sendMessage({ command: "resetToCommit", repo: repo(), commitHash: hash, resetMode: <GitResetMode>mode }),
            source
          )
      },
      ...this.context.reviewItems(hash),
      null,
      {
        title: l10n.copyCommitHash,
        onClick: () => sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash })
      }
    ];
  }

  /**
   * Confirms an action that applies a commit's change, which for a merge
   * commit is relative to one of its parents: a plain commit is confirmed,
   * a merge asks which parent, numbered from 1 as Git's --mainline is.
   */
  private withParent(
    hash: string,
    confirm: string,
    yes: string,
    source: HTMLElement,
    run: (parentIndex: number) => void
  ) {
    const title = confirm.replace("{0}", `<b><i>${abbrevCommit(hash)}</i></b>`);
    const parents = this.context.commit(hash)?.parentHashes ?? [];
    if (parents.length <= 1) {
      showConfirmationDialog(title, () => run(0), source);
      return;
    }
    const options = parents.map((parentHash, index) => {
      const parent = this.context.commit(parentHash);
      return {
        name: abbrevCommit(parentHash) + (parent !== undefined ? ": " + parent.message : ""),
        value: (index + 1).toString()
      };
    });
    showSelectDialog(title, "1", options, yes, (parentIndex) => run(parseInt(parentIndex)), source);
  }
}
