/**
 * Toolbar glyphs, drawn on a 16x16 grid with a 1.6 unit stroke so they sit
 * evenly next to each other. Authored here rather than taken from the 2.0
 * icon set, which is baseline-derived and cannot be copied.
 */
export const toolbarIcon = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const STAR = "M8 1.8C8.6 5.6 10.4 7.4 14.2 8 10.4 8.6 8.6 10.4 8 14.2 7.4 10.4 5.6 8.6 1.8 8 5.6 7.4 7.4 5.6 8 1.8z";

export const toolbarIcons = {
  /** Magnifier: find. */
  search: toolbarIcon('<circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3.3 3.3"/>'),
  /** Cloud with an arrow down: get what is not on this computer. */
  download: toolbarIcon('<path d="M4.6 11.5a2.8 2.8 0 0 1-.2-5.6 3.8 3.8 0 0 1 7.3.6 2.5 2.5 0 0 1 .2 5"/><path d="M8 8v5.8M6 11.9l2 2 2-2"/>'),
  /** Panel with a filled rail: toggle the branch sidebar. */
  sidebar: toolbarIcon(
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6.5 3v10"/><path d="M4.2 5.5h.1M4.2 8h.1M4.2 10.5h.1"/>'
  ),
  /** The sidebar glyph with a dashed rail: a sidebar that hides until pointed at. */
  sidebarAuto: toolbarIcon(
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M6.5 3v10" stroke-dasharray="1.5 1.8"/><path d="M9 8h3"/><path d="m10.5 6.5 1.5 1.5-1.5 1.5"/>'
  ),
  /** An empty panel: the sidebar is hidden. */
  sidebarHidden: toolbarIcon('<rect x="2" y="3" width="12" height="10" rx="1.5"/>'),
  /** The sidebar glyph mirrored: toggle the changed-files panel on the right. */
  filesPanel: toolbarIcon(
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M9.5 3v10"/><path d="M11.8 5.5h.1M11.8 8h.1M11.8 10.5h.1"/>'
  ),
  /** Mirrored auto-hide glyph: right panel hides until pointed at. */
  filesPanelAuto: toolbarIcon(
    '<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M9.5 3v10" stroke-dasharray="1.5 1.8"/><path d="M7 8H4"/><path d="m5.5 6.5-1.5 1.5 1.5 1.5"/>'
  ),
  /** Three stacked lines: the app menu. */
  menu: toolbarIcon('<path d="M3 5h10"/><path d="M3 8h10"/><path d="M3 11h10"/>'),
  /** Horizontal ellipsis: the overflow menu. */
  more: toolbarIcon('<path d="M3.5 8h.1M8 8h.1M12.5 8h.1"/>'),
  /** Plus: move a working-tree file into the index. */
  plus: toolbarIcon('<path d="M8 3.5v9"/><path d="M3.5 8h9"/>'),
  /** Minus: take a file back out of the index. */
  minus: toolbarIcon('<path d="M3.5 8h9"/>'),
  /**
   * Tree disclosure, drawn as a stroked chevron on the same 16x16 grid as the
   * rest of these. The panel used a 10px text triangle, which reads as a
   * speck beside the label it belongs to.
   */
  chevronRight: toolbarIcon('<path d="M6 3.5 10.5 8 6 12.5"/>'),
  chevronDown: toolbarIcon('<path d="M3.5 6 8 10.5 12.5 6"/>'),
  chevronUp: toolbarIcon('<path d="M3.5 10 8 5.5 12.5 10"/>'),
  /** Magnifier with a plus or minus: make the text larger or smaller. */
  zoomIn: toolbarIcon('<circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3.3 3.3"/><path d="M5 7h4M7 5v4"/>'),
  zoomOut: toolbarIcon('<circle cx="7" cy="7" r="4.2"/><path d="m10.2 10.2 3.3 3.3"/><path d="M5 7h4"/>'),
  /** A line running on to the next: wrap long lines. */
  wrap: toolbarIcon('<path d="M2.5 4h11"/><path d="M2.5 8h9a2 2 0 0 1 0 4H8"/><path d="M9.5 10.5 8 12l1.5 1.5"/><path d="M2.5 12h3"/>'),
  /** A page with a plus and a minus: the files a change touched. */
  changedFiles: toolbarIcon('<path d="M4 2.5h5l3 3v8H4z"/><path d="M6.2 7.5h3.6M8 5.7v3.6M6.2 11.5h3.6"/>'),
  /** A page with lines: commit details. */
  details: toolbarIcon('<rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/>'),
  /** A commit node on a line: commit composer. */
  commit: toolbarIcon('<circle cx="8" cy="8" r="2.8"/><path d="M8 2.5v2.7M8 10.8v2.7"/>'),
  /** A folder: every file of the tree. */
  folder: toolbarIcon('<path d="M2.5 4.5a1 1 0 0 1 1-1h3l1.5 1.5h4.5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z"/>'),
  /** A speech bubble: comments. */
  comment: toolbarIcon('<path d="M3 3.5h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H8l-3 2.5v-2.5H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z"/>'),
  /** A four-pointed star: an AI agent. */
  agent: toolbarIcon(`<path d="${STAR}"/>`),
  /** The same star, solid: the agent asks for someone. */
  agentAttention: toolbarIcon(`<path d="${STAR}" fill="currentColor"/>`),
  /** A check in a circle: nothing to do. */
  clean: toolbarIcon('<circle cx="8" cy="8" r="6"/><path d="m5.4 8.3 1.9 1.9 3.4-4"/>'),
  /** A bin: delete. */
  trash: toolbarIcon('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5M6.8 7v3.8M9.2 7v3.8"/>'),
  /** Tick: mark done, or show that something is done. */
  check: toolbarIcon('<path d="m3.5 8.5 3 3 6-7"/>'),
  /** Arrow pointing left: go back. */
  arrowLeft: toolbarIcon('<path d="M13 8H3.5"/><path d="M7.5 4 3.5 8l4 4"/>'),
  /** Indented rows: show files nested in their folders. */
  treeView: toolbarIcon('<path d="M3 4h7"/><path d="M6 8h7"/><path d="M6 12h7"/><path d="M3.5 4v8h2"/><path d="M3.5 8h2"/>'),
  /** Flush rows: show files as one flat list of paths. */
  listView: toolbarIcon('<path d="M6 4h7"/><path d="M6 8h7"/><path d="M6 12h7"/><path d="M3 4h.1M3 8h.1M3 12h.1"/>'),
  /** Box with an arrow leaving it: hand what is open to another program. */
  externalLink: toolbarIcon(
    '<path d="M13 9.5v3a1.5 1.5 0 0 1-1.5 1.5h-8A1.5 1.5 0 0 1 2 12.5v-8A1.5 1.5 0 0 1 3.5 3h3"/><path d="M9.5 2.5H14v4.5"/><path d="M7 9 13.5 2.5"/>'
  ),
  /** Cross: throw working-tree changes away. */
  cross: toolbarIcon('<path d="M4.5 4.5l7 7"/><path d="M11.5 4.5l-7 7"/>'),
  /** Curved arrow back: clean or reset working-tree changes. */
  cleanWorkingTree: toolbarIcon(
    '<path d="M4.5 6.5H10a3.5 3.5 0 1 1 0 7H6"/><path d="M7 4 4.5 6.5 7 9"/>'
  ),
  /** A check in a speech bubble: a code review. */
  review: toolbarIcon(
    '<path d="M3 3.2h10a1 1 0 0 1 1 1v6.4a1 1 0 0 1-1 1H8.2L5 14.2v-2.6H3a1 1 0 0 1-1-1V4.2a1 1 0 0 1 1-1z"/><path d="m5.8 7.5 1.6 1.5 2.9-3.2"/>'
  )
};

export const svgIcons = {
  alert:
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path fill-rule="evenodd" d="M8.893 1.5c-.183-.31-.52-.5-.887-.5s-.703.19-.886.5L.138 13.499a.98.98 0 0 0 0 1.001c.193.31.53.501.886.501h13.964c.367 0 .704-.19.877-.5a1.03 1.03 0 0 0 .01-1.002L8.893 1.5zm.133 11.497H6.987v-2.003h2.039v2.003zm0-3.004H6.987V5.987h2.039v4.006z"/></svg>',
  branch:
    '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="16" viewBox="0 0 10 16"><path fill-rule="evenodd" d="M10 5c0-1.11-.89-2-2-2a1.993 1.993 0 0 0-1 3.72v.3c-.02.52-.23.98-.63 1.38-.4.4-.86.61-1.38.63-.83.02-1.48.16-2 .45V4.72a1.993 1.993 0 0 0-1-3.72C.88 1 0 1.89 0 3a2 2 0 0 0 1 1.72v6.56c-.59.35-1 .99-1 1.72 0 1.11.89 2 2 2 1.11 0 2-.89 2-2 0-.53-.2-1-.53-1.36.09-.06.48-.41.59-.47.25-.11.56-.17.94-.17 1.05-.05 1.95-.45 2.75-1.25S8.95 7.77 9 6.73h-.02C9.59 6.37 10 5.73 10 5zM2 1.8c.66 0 1.2.55 1.2 1.2 0 .65-.55 1.2-1.2 1.2C1.35 4.2.8 3.65.8 3c0-.65.55-1.2 1.2-1.2zm0 12.41c-.66 0-1.2-.55-1.2-1.2 0-.65.55-1.2 1.2-1.2.65 0 1.2.55 1.2 1.2 0 .65-.55 1.2-1.2 1.2zm6-8c-.66 0-1.2-.55-1.2-1.2 0-.65.55-1.2 1.2-1.2.65 0 1.2.55 1.2 1.2 0 .65-.55 1.2-1.2 1.2z"/></svg>',
  /**
   * Marks the branch HEAD is on. It is the only icon a ref label carries, so
   * it has to read as "you are here" at 14px rather than as decoration: a solid
   * triangle pointing into the name does that where a glyph would not.
   */
  currentBranch:
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path fill-rule="evenodd" d="M5 3.5l6 4.5-6 4.5z"/></svg>',
  close:
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="16" viewBox="0 0 12 16"><path fill-rule="evenodd" d="M7.48 8l3.75 3.75-1.48 1.48L6 9.48l-3.75 3.75-1.48-1.48L4.52 8 .77 4.25l1.48-1.48L6 6.52l3.75-3.75 1.48 1.48L7.48 8z"/></svg>',
  info: '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="16" viewBox="0 0 14 16"><path fill-rule="evenodd" d="M6.3 5.69a.942.942 0 0 1-.28-.7c0-.28.09-.52.28-.7.19-.18.42-.28.7-.28.28 0 .52.09.7.28.18.19.28.42.28.7 0 .28-.09.52-.28.7a1 1 0 0 1-.7.3c-.28 0-.52-.11-.7-.3zM8 7.99c-.02-.25-.11-.48-.31-.69-.2-.19-.42-.3-.69-.31H6c-.27.02-.48.13-.69.31-.2.2-.3.44-.31.69h1v3c.02.27.11.5.31.69.2.2.42.31.69.31h1c.27 0 .48-.11.69-.31.2-.19.3-.42.31-.69H8V7.98v.01zM7 2.3c-3.14 0-5.7 2.54-5.7 5.68 0 3.14 2.56 5.7 5.7 5.7s5.7-2.55 5.7-5.7c0-3.15-2.56-5.69-5.7-5.69v.01zM7 .98c3.86 0 7 3.14 7 7s-3.14 7-7 7-7-3.12-7-7 3.14-7 7-7z"/></svg>',
  tag: '<svg xmlns="http://www.w3.org/2000/svg" width="15" height="16" viewBox="0 0 15 16"><path fill-rule="evenodd" d="M7.73 1.73C7.26 1.26 6.62 1 5.96 1H3.5C2.13 1 1 2.13 1 3.5v2.47c0 .66.27 1.3.73 1.77l6.06 6.06c.39.39 1.02.39 1.41 0l4.59-4.59a.996.996 0 0 0 0-1.41L7.73 1.73zM2.38 7.09c-.31-.3-.47-.7-.47-1.13V3.5c0-.88.72-1.59 1.59-1.59h2.47c.42 0 .83.16 1.13.47l6.14 6.13-4.73 4.73-6.13-6.15zM3.01 3h2v2H3V3h.01z"/></svg>',
  loading:
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 12 16"><path fill-rule="evenodd" d="M10.24 7.4a4.15 4.15 0 0 1-1.2 3.6 4.346 4.346 0 0 1-5.41.54L4.8 10.4.5 9.8l.6 4.2 1.31-1.26c2.36 1.74 5.7 1.57 7.84-.54a5.876 5.876 0 0 0 1.74-4.46l-1.75-.34zM2.96 5a4.346 4.346 0 0 1 5.41-.54L7.2 5.6l4.3.6-.6-4.2-1.31 1.26c-2.36-1.74-5.7-1.57-7.85.54C.5 5.03-.06 6.65.01 8.26l1.75.35A4.17 4.17 0 0 1 2.96 5z"/></svg>',
  openFolder:
    '<svg xmlns="http://www.w3.org/2000/svg" class="openFolderIcon" viewBox="0 0 30 30"><path d="M 5 4 C 3.895 4 3 4.895 3 6 L 3 9 L 3 11 L 22 11 L 27 11 L 27 8 C 27 6.895 26.105 6 25 6 L 12.199219 6 L 11.582031 4.9707031 C 11.221031 4.3687031 10.570187 4 9.8671875 4 L 5 4 z M 2.5019531 13 C 1.4929531 13 0.77040625 13.977406 1.0664062 14.941406 L 4.0351562 24.587891 C 4.2941563 25.426891 5.0692656 26 5.9472656 26 L 15 26 L 24.052734 26 C 24.930734 26 25.705844 25.426891 25.964844 24.587891 L 28.933594 14.941406 C 29.229594 13.977406 28.507047 13 27.498047 13 L 15 13 L 2.5019531 13 z"/></svg>',
  closedFolder:
    '<svg xmlns="http://www.w3.org/2000/svg" class="closedFolderIcon" viewBox="0 0 30 30"><path d="M 4 3 C 2.895 3 2 3.895 2 5 L 2 8 L 13 8 L 28 8 L 28 7 C 28 5.895 27.105 5 26 5 L 11.199219 5 L 10.582031 3.9707031 C 10.221031 3.3687031 9.5701875 3 8.8671875 3 L 4 3 z M 3 10 C 2.448 10 2 10.448 2 11 L 2 23 C 2 24.105 2.895 25 4 25 L 26 25 C 27.105 25 28 24.105 28 23 L 28 11 C 28 10.448 27.552 10 27 10 L 3 10 z"/></svg>',
  file: '<svg xmlns="http://www.w3.org/2000/svg" class="fileIcon" viewBox="0 0 30 30"><path d="M24.707,8.793l-6.5-6.5C18.019,2.105,17.765,2,17.5,2H7C5.895,2,5,2.895,5,4v22c0,1.105,0.895,2,2,2h16c1.105,0,2-0.895,2-2 V9.5C25,9.235,24.895,8.981,24.707,8.793z M18,10c-0.552,0-1-0.448-1-1V3.904L23.096,10H18z"/></svg>'
};
