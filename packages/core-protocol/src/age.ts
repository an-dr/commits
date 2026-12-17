import type { LocalizedStrings } from "./l10nContract";

/** How long ago `time` was, in words. */
export function age(time: string, now: Date, l10n: LocalizedStrings): string {
  const minutes = Math.floor((now.getTime() - Date.parse(time)) / 60_000);
  if (Number.isNaN(minutes)) return l10n.ageUnknown;
  if (minutes < 1) return l10n.ageNow;
  if (minutes < 60) return l10n.ageMinutes.replace("{0}", String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return l10n.ageHours.replace("{0}", String(hours));
  return l10n.ageDays.replace("{0}", String(Math.floor(hours / 24)));
}
