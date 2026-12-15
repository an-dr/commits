import { refInvalid } from "./utils/git";
import { escapeHtml } from "./utils/html";
import { svgIcons } from "./utils/icons";
import type { DialogInput } from "./webviewTypes";
import { l10n } from "./strings";

/** The element a dialog was opened from, highlighted while it is open. */
let sourceElem: HTMLElement | null = null;

/**
 * The elements are looked up per call rather than cached, so this module has
 * no import-order dependency on the panel markup and cannot hold a stale node.
 */
function getDialog(): HTMLElement {
  return document.getElementById("dialog")!;
}

function getBacking(): HTMLElement {
  return document.getElementById("dialogBacking")!;
}

export function showConfirmationDialog(
  message: string,
  confirmed: () => void,
  source: HTMLElement | null
) {
  showDialog(
    message,
    l10n.dialogYes,
    l10n.dialogCancel,
    () => {
      hideDialog();
      confirmed();
    },
    source
  );
}

export function showRefInputDialog(
  message: string,
  defaultValue: string,
  actionName: string,
  actioned: (value: string) => void,
  source: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "text-ref", name: "", default: defaultValue }],
    actionName,
    (values) => actioned(values[0]),
    source
  );
}

/** Like `showRefInputDialog`, but for a name that is not a ref (e.g. a remote). */
export function showTextInputDialog(
  message: string,
  defaultValue: string,
  actionName: string,
  actioned: (value: string) => void,
  source: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "text", name: "", default: defaultValue, placeholder: null }],
    actionName,
    (values) => actioned(values[0]),
    source
  );
}

export function showCheckboxDialog(
  message: string,
  checkboxLabel: string,
  checkboxValue: boolean,
  actionName: string,
  actioned: (value: boolean) => void,
  source: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "checkbox", name: checkboxLabel, value: checkboxValue }],
    actionName,
    (values) => actioned(values[0] === "checked"),
    source
  );
}

export function showSelectDialog(
  message: string,
  defaultValue: string,
  options: { name: string; value: string }[],
  actionName: string,
  actioned: (value: string) => void,
  source: HTMLElement | null
) {
  showFormDialog(
    message,
    [{ type: "select", name: "", options: options, default: defaultValue }],
    actionName,
    (values) => actioned(values[0]),
    source
  );
}

export function showFormDialog(
  message: string,
  inputs: DialogInput[],
  actionName: string,
  actioned: (values: string[]) => void,
  source: HTMLElement | null
) {
  const dialog = getDialog();
  let textRefInput = -1;
  const multiElementForm = inputs.length > 1;
  let html =
    message + '<br><table class="dialogForm ' + (multiElementForm ? "multi" : "single") + '">';
  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    html += "<tr>" + (multiElementForm ? "<td>" + input.name + "</td>" : "") + "<td>";
    if (input.type === "select") {
      html += '<select id="dialogInput' + i + '">';
      for (let j = 0; j < input.options.length; j++) {
        html +=
          '<option value="' +
          input.options[j].value +
          '"' +
          (input.options[j].value === input.default ? " selected" : "") +
          ">" +
          escapeHtml(input.options[j].name) +
          "</option>";
      }
      html += "</select>";
    } else if (input.type === "checkbox") {
      html +=
        '<span class="dialogFormCheckbox"><label><input id="dialogInput' +
        i +
        '" type="checkbox"' +
        (input.value ? " checked" : "") +
        "/>" +
        (multiElementForm ? "" : input.name) +
        "</label></span>";
    } else {
      html +=
        '<input id="dialogInput' +
        i +
        '" type="text" value="' +
        escapeHtml(input.default) +
        '"' +
        (input.type === "text" && input.placeholder !== null
          ? ' placeholder="' + escapeHtml(input.placeholder) + '"'
          : "") +
        "/>";
      if (input.type === "text-ref") {
        textRefInput = i;
      }
    }
    html += "</td></tr>";
  }
  html += "</table>";
  showDialog(
    html,
    actionName,
    l10n.dialogCancel,
    () => {
      if (dialog.className === "active noInput" || dialog.className === "active inputInvalid") {
        return;
      }
      const values = [];
      for (let i = 0; i < inputs.length; i++) {
        const input = inputs[i],
          elem = document.getElementById("dialogInput" + i);
        if (input.type === "select") {
          values.push((<HTMLSelectElement>elem).value);
        } else if (input.type === "checkbox") {
          values.push((<HTMLInputElement>elem).checked ? "checked" : "unchecked");
        } else {
          values.push((<HTMLInputElement>elem).value);
        }
      }
      hideDialog();
      actioned(values);
    },
    source
  );

  if (textRefInput > -1) {
    const dialogInput = <HTMLInputElement>document.getElementById("dialogInput" + textRefInput),
      dialogAction = document.getElementById("dialogAction")!;
    if (dialogInput.value === "") {
      dialog.className = "active noInput";
    }
    dialogInput.focus();
    dialogInput.addEventListener("keyup", () => {
      const noInput = dialogInput.value === "",
        invalidInput = dialogInput.value.match(refInvalid) !== null;
      const newClassName = "active" + (noInput ? " noInput" : invalidInput ? " inputInvalid" : "");
      if (dialog.className !== newClassName) {
        dialog.className = newClassName;
        dialogAction.title = invalidInput ? l10n.invalidCharacters.replace("{0}", actionName) : "";
      }
    });
  }
}

export function showErrorDialog(
  message: string,
  reason: string | null,
  source: HTMLElement | null
) {
  showDialog(
    svgIcons.alert +
      message +
      (reason !== null
        ? '<br><span class="errorReason">' + escapeHtml(reason).split("\n").join("<br>") + "</span>"
        : ""),
    null,
    l10n.dialogDismiss,
    null,
    source
  );
}

export function showActionRunningDialog(command: string) {
  showDialog(
    '<span id="actionRunning">' + svgIcons.loading + command + " ...</span>",
    null,
    l10n.dialogDismiss,
    null,
    null
  );
}

export interface CleanWorkingTreeOptions {
  stash: boolean;
  stashMessage: string;
  revertTracked: boolean;
  cleanUntracked: boolean;
  resetSubmodules: boolean;
}

const CLEAN_WORKING_TREE_STORAGE_KEY = "commits.cleanWorkingTreeConfig";

const DEFAULT_CLEAN_OPTIONS: CleanWorkingTreeOptions = {
  stash: false,
  stashMessage: "",
  revertTracked: true,
  cleanUntracked: false,
  resetSubmodules: false
};

export function loadCleanWorkingTreeOptions(): CleanWorkingTreeOptions {
  try {
    const raw = window.localStorage?.getItem(CLEAN_WORKING_TREE_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_CLEAN_OPTIONS };
    }
    const parsed = JSON.parse(raw) as Partial<CleanWorkingTreeOptions>;
    return {
      stash: typeof parsed.stash === "boolean" ? parsed.stash : DEFAULT_CLEAN_OPTIONS.stash,
      stashMessage: typeof parsed.stashMessage === "string" ? parsed.stashMessage : "",
      revertTracked:
        typeof parsed.revertTracked === "boolean"
          ? parsed.revertTracked
          : DEFAULT_CLEAN_OPTIONS.revertTracked,
      cleanUntracked:
        typeof parsed.cleanUntracked === "boolean"
          ? parsed.cleanUntracked
          : DEFAULT_CLEAN_OPTIONS.cleanUntracked,
      resetSubmodules:
        typeof parsed.resetSubmodules === "boolean"
          ? parsed.resetSubmodules
          : DEFAULT_CLEAN_OPTIONS.resetSubmodules
    };
  } catch {
    return { ...DEFAULT_CLEAN_OPTIONS };
  }
}

export function saveCleanWorkingTreeOptions(options: CleanWorkingTreeOptions) {
  try {
    window.localStorage?.setItem(CLEAN_WORKING_TREE_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // Storage may be unavailable in restricted webview contexts.
  }
}

/** Mounts a modern `.ncdModal` overlay and wires backdrop/Escape/close dismissal. */
function openModernModal(modalHtml: string, onMount: (overlay: HTMLElement, close: () => void) => void) {
  document.getElementById("ncdOverlay")?.remove();
  const overlay = document.createElement("div");
  overlay.id = "ncdOverlay";
  overlay.innerHTML = modalHtml;
  document.body.appendChild(overlay);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    overlay.remove();
  };
  document.addEventListener("keydown", onKeyDown);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) {
      close();
    }
  });
  for (const btn of Array.from(overlay.querySelectorAll<HTMLElement>("[data-modal-close]"))) {
    btn.addEventListener("click", close);
  }
  onMount(overlay, close);
}

/**
 * Opens a configurable Clean Working Tree modal with checkboxes for stashing
 * (with an optional message), reverting tracked files, cleaning untracked
 * files, and resetting submodules. Persists the last confirmed configuration.
 */
export function showCleanWorkingTreeDialog(
  actioned: (options: CleanWorkingTreeOptions) => void,
  _source: HTMLElement | null
) {
  const initial = loadCleanWorkingTreeOptions();
  const html =
    `<div class="ncdModal ncdAuthorModal" role="dialog" aria-modal="true" aria-labelledby="ncdModalTitle">` +
    `<div class="ncdModalHead"><span id="ncdModalTitle">${escapeHtml(l10n.cleanWorkingTreeTitle)}</span>` +
    `<button type="button" class="ncdIconBtn" data-modal-close title="${escapeHtml(l10n.ncdClose)}" aria-label="${escapeHtml(l10n.ncdClose)}">&#x2715;</button>` +
    `</div>` +
    `<div class="ncdScopes">` +
    `<div class="ncdScopeGroup" id="cleanOptStashGroup">` +
    `<label class="ncdScopeRow"><input id="cleanOptStash" type="checkbox"${initial.stash ? " checked" : ""}/><span><b>${escapeHtml(l10n.cleanWorkingTreeStash)}</b><span class="ncdMuted">git stash push</span></span></label>` +
    `<div id="cleanOptStashMsgRow" class="ncdScopeExtra${initial.stash ? " open" : ""}"><div><input id="cleanOptStashMsg" class="ncdScopeInput" type="text" autocomplete="off" value="${escapeHtml(initial.stashMessage)}" placeholder="${escapeHtml(l10n.cleanWorkingTreeStashMessagePlaceholder)}"/></div></div>` +
    `</div>` +
    `<label class="ncdScope"><input id="cleanOptTracked" type="checkbox"${initial.revertTracked ? " checked" : ""}/><span><b>${escapeHtml(l10n.cleanWorkingTreeRevertTracked)}</b></span></label>` +
    `<label class="ncdScope"><input id="cleanOptUntracked" type="checkbox"${initial.cleanUntracked ? " checked" : ""}/><span><b>${escapeHtml(l10n.cleanWorkingTreeCleanUntracked)}</b></span></label>` +
    `<label class="ncdScope"><input id="cleanOptSubmodules" type="checkbox"${initial.resetSubmodules ? " checked" : ""}/><span><b>${escapeHtml(l10n.cleanWorkingTreeResetSubmodules)}</b><span class="ncdMuted">git submodule update --init --recursive --force</span></span></label>` +
    `</div>` +
    `<div class="ncdModalFoot">` +
    `<button type="button" class="ncdBtn" data-modal-close>${escapeHtml(l10n.dialogCancel)}</button>` +
    `<button type="button" id="cleanOptSubmit" class="ncdBtn primary">${escapeHtml(l10n.cleanWorkingTreeSubmit)}</button>` +
    `</div></div>`;

  openModernModal(html, (overlay, close) => {
    const stashBox = overlay.querySelector<HTMLInputElement>("#cleanOptStash")!;
    const stashMsgRow = overlay.querySelector<HTMLElement>("#cleanOptStashMsgRow")!;
    const stashMsgInput = overlay.querySelector<HTMLInputElement>("#cleanOptStashMsg")!;
    const trackedBox = overlay.querySelector<HTMLInputElement>("#cleanOptTracked")!;
    const untrackedBox = overlay.querySelector<HTMLInputElement>("#cleanOptUntracked")!;
    const submodulesBox = overlay.querySelector<HTMLInputElement>("#cleanOptSubmodules")!;
    const submitBtn = overlay.querySelector<HTMLButtonElement>("#cleanOptSubmit")!;

    const syncState = () => {
      stashMsgRow.classList.toggle("open", stashBox.checked);
      stashMsgInput.disabled = !stashBox.checked;
      const anyChecked =
        stashBox.checked || trackedBox.checked || untrackedBox.checked || submodulesBox.checked;
      submitBtn.disabled = !anyChecked;
    };

    for (const box of [stashBox, trackedBox, untrackedBox, submodulesBox]) {
      box.addEventListener("change", () => {
        syncState();
        if (box === stashBox && stashBox.checked) {
          stashMsgInput.focus();
        }
      });
    }
    submitBtn.addEventListener("click", () => {
      if (submitBtn.disabled) {
        return;
      }
      const options: CleanWorkingTreeOptions = {
        stash: stashBox.checked,
        stashMessage: stashMsgInput.value,
        revertTracked: trackedBox.checked,
        cleanUntracked: untrackedBox.checked,
        resetSubmodules: submodulesBox.checked
      };
      saveCleanWorkingTreeOptions(options);
      close();
      actioned(options);
    });
    syncState();
  });
}

export interface PruneLocalBranchesOptions {
  fetchPrune: boolean;
  deleteGone: boolean;
  deleteMerged: boolean;
  forceDeleteGone: boolean;
}

/**
 * Opens the Clean Up Local Branches modal with checkboxes for fetching with
 * `--prune`, deleting `[gone]` branches (with optional force-delete), and
 * deleting branches merged into HEAD.
 */
export function showPruneBranchesDialog(
  actioned: (options: PruneLocalBranchesOptions) => void,
  _source: HTMLElement | null
) {
  const html =
    `<div class="ncdModal ncdAuthorModal" role="dialog" aria-modal="true" aria-labelledby="ncdModalTitle">` +
    `<div class="ncdModalHead"><span id="ncdModalTitle">${escapeHtml(l10n.pruneBranchesTitle)}</span>` +
    `<button type="button" class="ncdIconBtn" data-modal-close title="${escapeHtml(l10n.ncdClose)}" aria-label="${escapeHtml(l10n.ncdClose)}">&#x2715;</button>` +
    `</div>` +
    `<div class="ncdScopes">` +
    `<label class="ncdScope"><input id="pruneOptFetch" type="checkbox" checked/><span><b>${escapeHtml(l10n.pruneBranchesFetchFirst)}</b></span></label>` +
    `<div class="ncdScopeGroup">` +
    `<label class="ncdScopeRow"><input id="pruneOptGone" type="checkbox" checked/><span><b>${escapeHtml(l10n.pruneBranchesDeleteGone)}</b></span></label>` +
    `<div id="pruneOptForceRow" class="ncdScopeExtra open"><div><label class="ncdScopeSubOption"><input id="pruneOptForce" type="checkbox"/><span>${escapeHtml(l10n.pruneBranchesForceGone)}</span></label></div></div>` +
    `</div>` +
    `<label class="ncdScope"><input id="pruneOptMerged" type="checkbox"/><span><b>${escapeHtml(l10n.pruneBranchesDeleteMerged)}</b></span></label>` +
    `</div>` +
    `<div class="ncdModalFoot">` +
    `<button type="button" class="ncdBtn" data-modal-close>${escapeHtml(l10n.dialogCancel)}</button>` +
    `<button type="button" id="pruneOptSubmit" class="ncdBtn primary">${escapeHtml(l10n.pruneBranchesSubmit)}</button>` +
    `</div></div>`;

  openModernModal(html, (overlay, close) => {
    const fetchBox = overlay.querySelector<HTMLInputElement>("#pruneOptFetch")!;
    const goneBox = overlay.querySelector<HTMLInputElement>("#pruneOptGone")!;
    const forceRow = overlay.querySelector<HTMLElement>("#pruneOptForceRow")!;
    const forceBox = overlay.querySelector<HTMLInputElement>("#pruneOptForce")!;
    const mergedBox = overlay.querySelector<HTMLInputElement>("#pruneOptMerged")!;
    const submitBtn = overlay.querySelector<HTMLButtonElement>("#pruneOptSubmit")!;

    const syncState = () => {
      forceRow.classList.toggle("open", goneBox.checked);
      forceBox.disabled = !goneBox.checked;
      if (!goneBox.checked) {
        forceBox.checked = false;
      }
      const anyChecked = fetchBox.checked || goneBox.checked || mergedBox.checked;
      submitBtn.disabled = !anyChecked;
    };

    for (const box of [fetchBox, goneBox, mergedBox]) {
      box.addEventListener("change", syncState);
    }
    submitBtn.addEventListener("click", () => {
      if (submitBtn.disabled) {
        return;
      }
      const options: PruneLocalBranchesOptions = {
        fetchPrune: fetchBox.checked,
        deleteGone: goneBox.checked,
        forceDeleteGone: forceBox.checked,
        deleteMerged: mergedBox.checked
      };
      close();
      actioned(options);
    });
    syncState();
  });
}

export function showDialog(
  html: string,
  actionName: string | null,
  dismissName: string,
  actioned: (() => void) | null,
  source: HTMLElement | null
) {
  const dialog = getDialog();
  getBacking().className = "active";
  dialog.className = "active";
  dialog.innerHTML =
    html +
    "<br>" +
    (actionName !== null
      ? '<div id="dialogAction" class="roundedBtn">' + actionName + "</div>"
      : "") +
    '<div id="dialogDismiss" class="roundedBtn">' +
    dismissName +
    "</div>";
  if (actionName !== null && actioned !== null) {
    document.getElementById("dialogAction")!.addEventListener("click", actioned);
  }
  document.getElementById("dialogDismiss")!.addEventListener("click", hideDialog);

  sourceElem = source;
  if (sourceElem !== null) {
    sourceElem.classList.add("dialogActive");
  }
}

export function hideDialog() {
  const dialog = getDialog();
  getBacking().className = "";
  dialog.className = "";
  dialog.innerHTML = "";
  if (sourceElem !== null) {
    sourceElem.classList.remove("dialogActive");
    sourceElem = null;
  }
}

export function isDialogOpen(): boolean {
  return getDialog().classList.contains("active");
}
