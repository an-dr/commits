import type { GitCommitDetails } from "@an-dr/commits-core-protocol/git";
import type { GitWorkingTreeChange } from "@an-dr/commits-core-protocol/models";
import { type CommitDraft, joinCommitMessage, splitCommitMessage, wireChangesFooter } from "./changesPanelRender";
import {
  type AuthorForm,
  type DockAuthor,
  renderAuthorModal,
  renderWorkingTreeDock,
  TITLE_HARD_LIMIT,
  titleCounterClass
} from "./commitDetailsDock";
import { showErrorDialog } from "./dialog";
import { sendMessage } from "./utils/host";

/** What the composer needs from the page it sits on. */
export interface CommitComposerHost {
  /** The repository, branch, HEAD commit, and working tree the next commit applies to. */
  context(): {
    repo: string | null;
    branch: string | null;
    head: string | null;
    changes: readonly GitWorkingTreeChange[];
  };
  /** Puts the form's markup where this page shows it. */
  paint(html: string): void;
  /** The draft or the amend choice changed, for a page that persists them. */
  changed?(): void;
}

/** The identity Git would record, as the host read it. */
interface Identity {
  name: string;
  email: string;
  scope: string | null;
}

/** Shows one window centred over the whole page, replacing any open one. */
export function showOverlay(html: string) {
  closeOverlay();
  const overlay = document.createElement("div");
  overlay.id = "ncdOverlay";
  overlay.innerHTML = html;
  document.body.appendChild(overlay);
}

export function closeOverlay() {
  document.getElementById("ncdOverlay")?.remove();
}

/** Grows the description editor with its text, up to the stylesheet's cap. */
export function fitBodyEditor() {
  const body = document.getElementById("changesBody") as HTMLTextAreaElement | null;
  if (body !== null) {
    body.style.height = "auto";
    body.style.height = body.scrollHeight + 2 + "px";
  }
}

/** The trimmed text of an input, or empty when it is not on the page. */
function inputValue(id: string): string {
  return (document.getElementById(id) as HTMLInputElement | null)?.value.trim() ?? "";
}

/**
 * The commit form: title and description with Write and Preview, amend, the
 * author line and its window, and the commit itself.
 *
 * Every page that commits mounts this one component, so the rules for the
 * draft, a one-off author, and amend live in one place. The draft object is
 * kept by reference, so a page may hold it in its persisted state.
 */
export class CommitComposer {
  private amendValue: boolean;
  private identity: Identity | null = null;
  /** A one-off author for the next commit only; null uses the configured one. */
  private authorOverride: { name: string; email: string } | null = null;
  private preview = false;
  /** The commit whose message amend asked for, until its details arrive. */
  private amendFillHash: string | null = null;
  private fillDraft: (draft: CommitDraft) => void = () => {};

  constructor(
    private readonly host: CommitComposerHost,
    private readonly draft: CommitDraft = { title: "", body: "" },
    amend = false
  ) {
    this.amendValue = amend;
    this.registerListeners();
  }

  public get amend(): boolean {
    return this.amendValue;
  }

  /** Paints the form for the current draft, author, and change counts. */
  public render() {
    const { branch, head, changes } = this.host.context();
    this.host.paint(
      renderWorkingTreeDock({
        draft: this.draft,
        amend: this.amendValue,
        branch,
        head,
        staged: changes.filter((change) => change.staged).length,
        unstaged: changes.filter((change) => !change.staged || change.editedSinceStaged).length,
        author: this.author(),
        preview: this.preview
      })
    );
    this.wireFooter();
    fitBodyEditor();
  }

  /** Takes the identity the host read; a failed read shows as an empty author. */
  public setIdentity(name: string, email: string, scope: string | null, error: string | null) {
    this.identity = error !== null && name === "" ? { name: "", email: "", scope: null } : { name, email, scope };
  }

  /** Closes out a change of the configured identity, then reads it back. */
  public afterSetIdentity(status: string | null, errorTitle: string) {
    if (status !== null) {
      showErrorDialog(errorTitle, status, null);
    }
    const { repo } = this.host.context();
    if (repo !== null) {
      sendMessage({ command: "authorIdentity", repo });
    }
  }

  /**
   * Takes a commit-details reply that amend asked for, so it fills the fields
   * instead of opening the details view. False for any other reply.
   */
  public consumeAmendDetails(details: GitCommitDetails | null): boolean {
    if (this.amendFillHash === null || details === null || details.hash !== this.amendFillHash) {
      return false;
    }
    this.amendFillHash = null;
    this.fillDraft(splitCommitMessage(details.body));
    return true;
  }

  /** Clears everything that belonged to the commit just made. */
  public reset() {
    this.draft.title = "";
    this.draft.body = "";
    this.amendValue = false;
    this.authorOverride = null;
    this.preview = false;
    this.host.changed?.();
  }

  /** Who the next commit would be recorded as: the one-off author, else the configured one. */
  private author(): DockAuthor | null {
    if (this.authorOverride !== null) {
      return { ...this.authorOverride, source: "commit" };
    }
    return this.identity === null
      ? null
      : { name: this.identity.name, email: this.identity.email, source: this.identity.scope };
  }

  private wireFooter() {
    const footer = wireChangesFooter({
      draft: this.draft,
      onChange: (_draft, amend) => {
        this.amendValue = amend;
        this.host.changed?.();
      },
      onCommit: () => this.commit(),
      onAmendChecked: () => {
        const { repo, head } = this.host.context();
        if (repo === null || head === null) {
          return;
        }
        this.amendFillHash = head;
        sendMessage({ command: "commitDetails", repo, commitHash: head });
      }
    });
    this.fillDraft = footer.fillDraft;
  }

  private commit() {
    const { repo } = this.host.context();
    if (repo === null || this.draft.title.trim() === "") {
      return;
    }
    sendMessage({
      command: "commitChanges",
      repo,
      message: joinCommitMessage(this.draft),
      amend: this.amendValue,
      ...(this.authorOverride === null
        ? {}
        : { author: `${this.authorOverride.name} <${this.authorOverride.email}>` })
    });
  }

  /** Opens the author window, starting from whoever the next commit would be recorded as. */
  private openAuthorModal() {
    const author = this.author();
    const form: AuthorForm = {
      name: author?.name ?? "",
      email: author?.email ?? "",
      scope: this.authorOverride !== null ? "commit" : author?.source === "global" ? "global" : "local"
    };
    showOverlay(renderAuthorModal(form));
    document.getElementById("ncdAuthorName")?.focus();
  }

  /** Applies the author window: a one-off author for the next commit, or a config write. */
  private saveAuthor() {
    const name = inputValue("ncdAuthorName");
    const email = inputValue("ncdAuthorEmail");
    const scope = document.querySelector<HTMLInputElement>("input[name=ncdAuthorScope]:checked")?.value ?? "local";
    const { repo } = this.host.context();
    if (name === "" || email === "" || repo === null) {
      document.getElementById(name === "" ? "ncdAuthorName" : "ncdAuthorEmail")?.focus();
      return;
    }
    closeOverlay();
    if (scope === "commit") {
      this.authorOverride = { name, email };
      this.render();
      return;
    }
    this.authorOverride = null;
    sendMessage({ command: "setAuthorIdentity", repo, name, email, scope: scope === "global" ? "global" : "local" });
  }

  /**
   * The form and its window are re-rendered, so their controls are routed
   * through listeners on the document; other actions are left to the page.
   */
  private registerListeners() {
    document.addEventListener("click", (e) => {
      const button = (e.target as Element).closest?.<HTMLElement>("[data-ncd-action]");
      switch (button?.dataset.ncdAction) {
        case "writeBody":
        case "previewBody":
          this.preview = button.dataset.ncdAction === "previewBody";
          this.render();
          if (!this.preview) {
            document.getElementById("changesBody")?.focus();
          }
          break;
        case "editAuthor":
          this.openAuthorModal();
          break;
        case "saveAuthor":
          this.saveAuthor();
          break;
        case "resetAuthor":
          this.authorOverride = null;
          closeOverlay();
          this.render();
          break;
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.target as Element).closest?.(".ncdAuthorModal") !== null) {
        e.preventDefault();
        this.saveAuthor();
      }
    });
    document.addEventListener("input", (e) => {
      const target = e.target as HTMLElement;
      if (target.id === "changesBody") {
        fitBodyEditor();
      }
      const counter = document.getElementById("ncdTitleCounter");
      if (target.id === "changesTitle" && counter !== null) {
        const title = (target as HTMLInputElement).value;
        counter.textContent = `${title.trim().length}/${TITLE_HARD_LIMIT}`;
        counter.className = "ncdCounter" + titleCounterClass(title);
      }
    });
  }
}
