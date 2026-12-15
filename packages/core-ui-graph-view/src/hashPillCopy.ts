import { sendMessage } from "@an-dr/commits-core-ui-widgets/utils/host";

/**
 * Copies a commit's full hash when its ID pill is clicked, and says so on the
 * pill for a moment. Captured, so the click never also selects the row.
 */
export function registerHashPillCopy(table: HTMLElement): void {
  table.addEventListener(
    "click",
    (e: MouseEvent) => {
      const pill = (<Element>e.target).closest<HTMLElement>(".idHashPill");
      const hash = pill?.dataset.hash;
      if (pill === null || hash === undefined || hash === "") {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      sendMessage({ command: "copyToClipboard", type: "Commit Hash", data: hash });
      const original = pill.dataset.abbrev ?? pill.textContent ?? "";
      pill.dataset.abbrev = original;
      pill.textContent = "Copied!";
      pill.classList.add("copied");
      window.setTimeout(() => {
        pill.textContent = original;
        pill.classList.remove("copied");
      }, 800);
    },
    true
  );
}
