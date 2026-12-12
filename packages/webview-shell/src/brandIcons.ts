/**
 * Unified Commits brand icons shared across the standalone desktop app and
 * extensions:
 * - `commitsIconLarge`: full icon with warm cream rounded-square background
 *   (About dialog, app/extension branding).
 * - `commitsIconSmall`: same colorful mark without background, using
 *   `currentColor` for the bottom node so it adapts to dark and light themes
 *   (title bar, compact chrome).
 * - `commitsIconMonochrome`: single-color (`currentColor`) mark for monochrome
 *   surfaces (VS Code activity bar, sidebar, tab icons).
 */

const MARK_PATHS = `
  <path d="M18 30v14a6 6 0 0 0 6 6h14a4 4 0 0 1 4 4v14" fill="none" stroke="COLOR_LEFT" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M50 30v40" fill="none" stroke="COLOR_CENTER" stroke-width="11" stroke-linecap="round"/>
  <path d="M82 30v14a6 6 0 0 1-6 6H62a4 4 0 0 0-4 4v14" fill="none" stroke="COLOR_RIGHT" stroke-width="11" stroke-linecap="round" stroke-linejoin="round"/>
  <circle cx="18" cy="18.5" r="10.5" fill="none" stroke="COLOR_LEFT" stroke-width="8"/>
  <circle cx="50" cy="18.5" r="10.5" fill="none" stroke="COLOR_CENTER" stroke-width="8"/>
  <circle cx="82" cy="18.5" r="10.5" fill="none" stroke="COLOR_RIGHT" stroke-width="8"/>
  <circle cx="50" cy="78.5" r="17" fill="COLOR_BASE"/>
`;

function renderMark(
  left: string,
  center: string,
  right: string,
  base: string
): string {
  return MARK_PATHS
    .replaceAll("COLOR_LEFT", left)
    .replaceAll("COLOR_CENTER", center)
    .replaceAll("COLOR_RIGHT", right)
    .replaceAll("COLOR_BASE", base);
}

/** Full colorful icon with cream rounded-square background (About, large surfaces). */
export function commitsIconLarge(size = 48): string {
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
    <rect width="100" height="100" rx="16" fill="#ece5c4"/>
    ${renderMark("#d6940a", "#004fa3", "#ca006d", "#000000")}
  </svg>`;
}

/** Colorful icon without background (title bar, small surfaces). */
export function commitsIconSmall(size = 18): string {
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
    ${renderMark("#d6940a", "#0066cc", "#d81b78", "currentColor")}
  </svg>`;
}

/** Monochrome icon in `currentColor` (VS Code activity bar / tab / sidebar). */
export function commitsIconMonochrome(size = 16): string {
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">
    ${renderMark("currentColor", "currentColor", "currentColor", "currentColor")}
  </svg>`;
}
