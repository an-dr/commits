/**
 * The localized strings every widget reads. The page entry installs them once,
 * before it builds any widget, the same way it installs the host transport.
 */
import type { LocalizedStrings } from "@an-dr/commits-core-protocol/l10nContract";

export let l10n: LocalizedStrings;

export function setLocalizedStrings(strings: LocalizedStrings): void {
  l10n = strings;
}
