import type { BranchPanel, BranchPanelRemoteInfo } from "@an-dr/commits-core-ui-widgets/branchPanel";
import { showContextMenu } from "@an-dr/commits-core-ui-widgets/contextMenu";
import {
  showActionRunningDialog,
  showCheckboxDialog,
  showCleanWorkingTreeDialog,
  showConfirmationDialog,
  showErrorDialog,
  showFormDialog,
  showPruneBranchesDialog,
  showRefInputDialog,
  showSelectDialog,
  showTextInputDialog
} from "@an-dr/commits-core-ui-widgets/dialog";
import { ELLIPSIS } from "@an-dr/commits-core-ui-widgets/utils/git";
import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";
import { escapeHtml } from "@an-dr/commits-core-ui-widgets/utils/html";
import type { ContextMenuElement } from "@an-dr/commits-core-ui-widgets/webviewTypes";
import { l10n } from "@an-dr/commits-core-ui-widgets/strings";

/** What the ref menus read from the view that opens them. */
export interface RefMenuContext {
  repo(): string | null;
  commitHead(): string | null;
  remoteInfo(): BranchPanelRemoteInfo;
  readonly branchFolders: Pick<BranchPanel, "hasLocalFolders" | "expandLocalFolders" | "collapseLocalFolders">;
  /** The review entries a branch menu offers for that branch. */
  branchReviewItems(branchName: string): ContextMenuElement[];
}

/** A branch as its menu sees it, whether shown in the table or the branch panel. */
export interface BranchRef {
  /** The branch name; for a remote-tracking branch, "<remote>/<branch>". */
  name: string;
  remote: boolean;
  /** The checked-out branch, which offers nothing that would delete or merge it. */
  current: boolean;
}

/**
 * The menus and dialogs for refs and remotes that are not tied to one commit:
 * branch and tag menus, checkout, push targets, the Local and remote headers of
 * the branch panel, adding a remote, and cleaning the working tree. The commit
 * table and the branch panel open the same menus from here.
 */
export class RefMenus {
  public constructor(private readonly context: RefMenuContext) {}

  public cleanWorkingTree(source: HTMLElement | null) {
    if (this.context.repo() === null) {
      return;
    }
    showCleanWorkingTreeDialog((options) => {
      sendMessage({
        command: "cleanWorkingTree",
        repo: this.context.repo()!,
        ...options
      });
    }, source);
  }

  /** The remote a plain push resolves to: the only remote, or the configured default. */
  private resolveRemote(): string | null {
    const names = Object.keys(this.context.remoteInfo().remotes);
    if (names.length === 1) {
      return names[0];
    }
    const configured = this.context.remoteInfo().defaultRemote;
    return configured !== null && names.includes(configured) ? configured : null;
  }

  /**
   * "Push" and "Push to...", shared by branch and tag menus in both the
   * sidebar and the graph. "Push" degrades to the same picker as "Push to..."
   * when no remote is configured or unambiguous, rather than guessing.
   */
  public pushItems(
    kind: "branch" | "tag",
    refName: string,
    source: HTMLElement | null
  ): ContextMenuElement[] {
    const remotes = Object.keys(this.context.remoteInfo().remotes);
    const runningLabel = kind === "branch" ? l10n.pushingBranch : l10n.pushingTag;
    const confirmText = kind === "branch" ? l10n.dialogPushBranchConfirm : l10n.dialogPushTagConfirm;
    const send = (remote: string, force = false) => {
      if (kind === "branch") {
        sendMessage({ command: "pushBranch", repo: this.context.repo()!, remote, branchName: refName, force });
      } else {
        sendMessage({ command: "pushTag", repo: this.context.repo()!, remote, tagName: refName });
      }
      showActionRunningDialog(runningLabel);
    };
    const pick = () => {
      if (remotes.length === 0) {
        showErrorDialog(l10n.noRemotesConfigured, null, source);
        return;
      }
      const title = l10n.dialogPushToTitle.replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`);
      const remoteOptions = remotes.map((name) => ({ name, value: name }));
      const defaultRemote = this.resolveRemote() ?? remotes[0];
      if (kind === "tag") {
        showSelectDialog(title, defaultRemote, remoteOptions, l10n.push, (remote) => send(remote), source);
        return;
      }
      // Only branches get rewritten history worth force pushing; the lease
      // keeps it from discarding remote commits that were never fetched.
      showFormDialog(
        title,
        [
          { type: "select" as const, name: l10n.dialogPushRemote, options: remoteOptions, default: defaultRemote },
          { type: "checkbox" as const, name: l10n.dialogPushForceWithLease, value: false }
        ],
        l10n.push,
        (values) => send(values[0], values[1] === "checked"),
        source
      );
    };
    return [
      {
        title: l10n.push + ELLIPSIS,
        onClick: () => {
          const remote = this.resolveRemote();
          if (remote === null) {
            pick();
            return;
          }
          showConfirmationDialog(
            confirmText
              .replace("{0}", `<b><i>${escapeHtml(refName)}</i></b>`)
              .replace("{1}", `<b><i>${escapeHtml(remote)}</i></b>`),
            () => send(remote),
            source
          );
        }
      },
      { title: l10n.pushTo + ELLIPSIS, onClick: pick }
    ];
  }

  /** Checks out a local branch, or a remote one into a new local branch the user names. */
  public checkout(branch: Pick<BranchRef, "name" | "remote">, source: HTMLElement | null) {
    if (!branch.remote) {
      sendMessage({ command: "checkoutBranch", repo: this.context.repo()!, branchName: branch.name, remoteBranch: null });
      return;
    }
    showRefInputDialog(
      l10n.dialogCreateBranchTitle.replace("{0}", `<b><i>${escapeHtml(branch.name)}</i></b>`),
      branch.name.split("/").at(-1)!,
      l10n.checkoutBranch,
      (newBranch) =>
        sendMessage({
          command: "checkoutBranch",
          repo: this.context.repo()!,
          branchName: newBranch,
          remoteBranch: branch.name
        }),
      source
    );
  }

  public branchMenu(branch: BranchRef, source: HTMLElement | null): ContextMenuElement[] {
    const name = branch.name;
    const menu: ContextMenuElement[] = branch.current
      ? []
      : [{ title: l10n.checkoutBranch + (branch.remote ? ELLIPSIS : ""), onClick: () => this.checkout(branch, source) }];
    if (branch.remote) {
      menu.push(this.mergeItem(name, source), ...this.remoteBranchItems(name, source));
    } else {
      menu.push(
        {
          title: l10n.renameBranch + ELLIPSIS,
          onClick: () =>
            showRefInputDialog(
              l10n.dialogRenameBranchTitle.replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`),
              name,
              l10n.dialogRenameBranchSubmit,
              (newName) => sendMessage({ command: "renameBranch", repo: this.context.repo()!, oldName: name, newName }),
              source
            )
        },
        ...this.pushItems("branch", name, source),
        ...this.context.branchReviewItems(name)
      );
      if (!branch.current) {
        menu.push(
          {
            title: l10n.deleteBranch + ELLIPSIS,
            onClick: () =>
              showCheckboxDialog(
                l10n.dialogDeleteConfirm
                  .replace("{0}", l10n.labelBranch)
                  .replace("{1}", `<b><i>${escapeHtml(name)}</i></b>`),
                l10n.dialogDeleteForceDelete,
                false,
                l10n.deleteBranch,
                (forceDelete) =>
                  sendMessage({ command: "deleteBranch", repo: this.context.repo()!, branchName: name, forceDelete }),
                source
              )
          },
          this.mergeItem(name, source)
        );
      }
    }
    menu.push(null, {
      title: l10n.copyBranchName,
      onClick: () => sendMessage({ command: "copyToClipboard", type: "Branch Name", data: name })
    });
    return menu;
  }

  private mergeItem(branchName: string, source: HTMLElement | null): ContextMenuElement {
    return {
      title: l10n.merge + ELLIPSIS,
      onClick: () =>
        showCheckboxDialog(
          l10n.dialogMergeConfirm
            .replace("{0}", `<b><i>${escapeHtml(branchName)}</i></b>`)
            .replace("{1}", l10n.labelCurrentBranch),
          l10n.dialogMergeNoFastForward,
          true,
          l10n.dialogYesMerge,
          (createNewCommit) =>
            sendMessage({ command: "mergeBranch", repo: this.context.repo()!, branchName, createNewCommit }),
          source
        )
    };
  }

  /** Pull and delete for a remote-tracking branch, "<remote>/<branch>". */
  private remoteBranchItems(name: string, source: HTMLElement | null): ContextMenuElement[] {
    // The remote name never contains a slash, so only the first one splits it.
    const slash = name.indexOf("/");
    const remote = name.slice(0, slash);
    const branchName = name.slice(slash + 1);
    return [
      {
        title: l10n.pullIntoCurrentBranch + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogPullBranchConfirm
              .replace("{0}", `<b><i>${escapeHtml(name)}</i></b>`)
              .replace("{1}", l10n.labelCurrentBranch),
            () => sendMessage({ command: "pullBranch", repo: this.context.repo()!, remote, branchName }),
            source
          )
      },
      {
        title: l10n.deleteRemoteBranch + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogDeleteConfirm
              .replace("{0}", l10n.labelBranch)
              .replace("{1}", `<b><i>${escapeHtml(name)}</i></b>`),
            () => sendMessage({ command: "deleteRemoteBranch", repo: this.context.repo()!, remote, branchName }),
            source
          )
      }
    ];
  }

  public tagMenu(tagName: string, source: HTMLElement | null): ContextMenuElement[] {
    const menu: ContextMenuElement[] = [
      {
        title: l10n.deleteTag + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogDeleteConfirm
              .replace("{0}", l10n.labelTag)
              .replace("{1}", `<b><i>${escapeHtml(tagName)}</i></b>`),
            () => sendMessage({ command: "deleteTag", repo: this.context.repo()!, tagName }),
            source
          )
      },
      ...this.pushItems("tag", tagName, source)
    ];
    menu.push(null, {
      title: l10n.copyTagName,
      onClick: () => sendMessage({ command: "copyToClipboard", type: "Tag Name", data: tagName })
    });
    return menu;
  }

  public addRemote() {
    showFormDialog(
      l10n.dialogAddRemoteTitle,
      [
        { type: "text", name: l10n.dialogAddRemoteName, default: "", placeholder: null },
        { type: "text", name: l10n.dialogAddRemoteUrl, default: "", placeholder: null }
      ],
      l10n.dialogAddRemoteSubmit,
      (values) =>
        sendMessage({ command: "addRemote", repo: this.context.repo()!, name: values[0], url: values[1] }),
      null
    );
  }

  public showLocalHeader(source: HTMLElement, event: MouseEvent) {
    const menu: ContextMenuElement[] = [
      {
        title: l10n.localHeaderPruneBranches,
        onClick: () => {
          if (this.context.repo() === null) {
            return;
          }
          showPruneBranchesDialog((options) => {
            sendMessage({
              command: "pruneLocalBranches",
              repo: this.context.repo()!,
              ...options
            });
          }, source);
        }
      },
      {
        title: l10n.localHeaderNewBranch,
        onClick: () => {
          if (this.context.repo() === null || this.context.commitHead() === null) {
            return;
          }
          showRefInputDialog(
            l10n.dialogCreateBranchTitle.replace("{0}", "<b><i>HEAD</i></b>"),
            "",
            l10n.createBranch,
            (branchName) =>
              sendMessage({
                command: "createBranch",
                repo: this.context.repo()!,
                commitHash: this.context.commitHead()!,
                branchName,
                force: false
              }),
            source
          );
        }
      },
      null,
      {
        title: l10n.localHeaderFetchAndPrune,
        onClick: () => {
          if (this.context.repo() === null) {
            return;
          }
          sendMessage({
            command: "pruneLocalBranches",
            repo: this.context.repo()!,
            fetchPrune: true,
            deleteGone: false,
            deleteMerged: false,
            forceDeleteGone: false
          });
        }
      }
    ];
    if (this.context.branchFolders.hasLocalFolders()) {
      menu.push(
        null,
        {
          title: l10n.localHeaderExpandFolders,
          onClick: () => this.context.branchFolders.expandLocalFolders()
        },
        {
          title: l10n.localHeaderCollapseFolders,
          onClick: () => this.context.branchFolders.collapseLocalFolders()
        }
      );
    }
    showContextMenu(event, menu, source);
  }

  public showRemoteHeader(remoteName: string, source: HTMLElement, event: MouseEvent) {
    const url = this.context.remoteInfo().remotes[remoteName] ?? "";
    const menu: ContextMenuElement[] = [
      {
        title: l10n.renameRemote + ELLIPSIS,
        onClick: () =>
          showTextInputDialog(
            l10n.dialogRenameRemoteTitle.replace("{0}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            remoteName,
            l10n.dialogRenameRemoteSubmit,
            (newName) =>
              sendMessage({ command: "renameRemote", repo: this.context.repo()!, oldName: remoteName, newName }),
            source
          )
      },
      {
        title: l10n.changeRemoteUrl + ELLIPSIS,
        onClick: () =>
          showTextInputDialog(
            l10n.dialogChangeRemoteUrlTitle.replace("{0}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            url,
            l10n.dialogChangeRemoteUrlSubmit,
            (newUrl) =>
              sendMessage({ command: "setRemoteUrl", repo: this.context.repo()!, name: remoteName, url: newUrl }),
            source
          )
      }
    ];
    if (this.context.remoteInfo().defaultRemote !== remoteName) {
      menu.push({
        title: l10n.setDefaultRemote,
        onClick: () => sendMessage({ command: "setDefaultRemote", repo: this.context.repo()!, name: remoteName })
      });
    }
    menu.push(
      {
        title: l10n.removeRemote + ELLIPSIS,
        onClick: () =>
          showConfirmationDialog(
            l10n.dialogDeleteConfirm
              .replace("{0}", l10n.labelRemote)
              .replace("{1}", `<b><i>${escapeHtml(remoteName)}</i></b>`),
            () => sendMessage({ command: "removeRemote", repo: this.context.repo()!, name: remoteName }),
            source
          )
      },
      null,
      {
        title: l10n.copyRemoteUrl,
        onClick: () => sendMessage({ command: "copyToClipboard", type: "Remote URL", data: url })
      }
    );
    showContextMenu(event, menu, source);
  }
}
