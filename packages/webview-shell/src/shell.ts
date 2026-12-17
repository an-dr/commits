/** The status pill, empty until the page fills its parts: repository, reviews, agents. */
export const STATUS_PILL =
  '<div id="statusPill">' +
  '<button id="activityStatus" class="statusPart" type="button"></button>' +
  '<button id="reviewStatus" class="statusPart" type="button" aria-haspopup="menu" aria-expanded="false" hidden></button>' +
  '<button id="agentStatus" class="statusPart" type="button" hidden></button>' +
  "</div>";

export function buildGraphShell(t: (message: string) => string): string {
  const text = (message: string) => escapeHtml(t(message));
  return `
    <!-- Outside #view on purpose: #view is position:fixed, and a fixed element
         always opens a stacking context, which would trap everything in here
         below the sibling panels no matter what z-index it carries. The
         toolbar's own overlays -- the app menu especially -- hang below the
         bar and over those panels, so the bar has to be their sibling. -->
    <div id="topBar">
      <div id="controls">
        <div id="controlsLeft">
          <div id="sidebarToggleBtn" class="iconBtn" title="${text("Toggle Branch Panel")}"></div>
          <div id="repoSelect" class="dropdown"></div>
          ${STATUS_PILL}
          <div id="openInBtn" class="iconBtn"></div>
          <div id="controlsSpacerBefore" class="controlsSpacer"></div>
          <span id="commitFilterControl"><input id="commitFilter" type="search" spellcheck="false" placeholder="${text("Filter commits...")}" title="${text("Filter by message, author, email, or hash")}"></span>
          <div id="findBtn" class="iconBtn" title="${text("Find Commits")}"></div>
          <div id="controlsSpacerAfter" class="controlsSpacer"></div>
        </div>
        <div id="controlsBtns">
          <div id="fetchBtn" class="iconBtn" title="${text("Fetch from Remote(s)")}"></div>
          <div id="pullBtn" class="iconBtn" title="${text("Pull Current Branch")}"></div>
          <div id="pushBtn" class="iconBtn" title="${text("Push Current Branch")}"></div>
          <div id="appMenuSlot"></div>
          <div id="moreBtn" class="iconBtn" title="${text("More Actions")}"></div>
          <div id="filesPanelToggleBtn" class="iconBtn" title="${text("Toggle Commit Panel")}"></div>
        </div>
      </div>
    </div>
    <div id="view" tabindex="-1">
      <div id="findWidget" aria-hidden="true">
        <input id="findInput" type="search" spellcheck="false" placeholder="${text("Find commits...")}">
        <span id="findMatchCount" aria-live="polite"></span>
        <button id="findPreviousBtn" title="${text("Previous Match")}" aria-label="${text("Previous Match")}">↑</button>
        <button id="findNextBtn" title="${text("Next Match")}" aria-label="${text("Next Match")}">↓</button>
        <button id="findCloseBtn" title="${text("Close")}" aria-label="${text("Close")}">×</button>
      </div>
      <aside id="branchPanelSidebar"><div id="branchPanel"></div><div id="branchPanelResizeHandle"></div></aside>
      <div id="repoInProgressBanner"></div>
      <div id="submoduleBanner"></div>
      <div id="graphScroll">
        <div id="content"><div id="commitGraph"></div><div id="commitTable"></div></div>
        <div id="footer"></div>
      </div>
    </div>
    <div id="filesPanel"></div>
    <div id="fullDiffPanel">
      <div id="fullDiffResizeHandle"></div>
      <div id="fullDiffHeader">
        <span id="fullDiffFilename"></span>
        <span id="fullDiffControls">
          <button id="fullDiffMode-unified" title="${text("Unified full file view")}">${text("Unified")}</button>
          <button id="fullDiffMode-sideBySide" title="${text("Side by side full file view")}">${text("Split")}</button>
          <button id="fullDiffMode-raw" title="${text("Raw git diff output")}">${text("Raw")}</button>
          <button id="fullDiffCompactBtn" title="${text("Fold long runs of unchanged lines")}">${text("Compact")}</button>
          <button id="fullDiffPrevChangeBtn" title="${text("Previous Change")}" aria-label="${text("Previous Change")}">▲</button>
          <span id="fullDiffChangeCounter" aria-live="polite"></span>
          <button id="fullDiffNextChangeBtn" title="${text("Next Change")}" aria-label="${text("Next Change")}">▼</button>
          <button id="fullDiffZoomOutBtn" title="${text("Smaller text")}" aria-label="${text("Smaller text")}">-</button>
          <button id="fullDiffZoomInBtn" title="${text("Larger text")}" aria-label="${text("Larger text")}">+</button>
          <button id="fullDiffWrapBtn" title="${text("Wrap long lines")}" aria-label="${text("Wrap long lines")}"></button>
        </span>
        <button id="fullDiffCloseBtn" title="${text("Close")}" aria-label="${text("Close")}">×</button>
      </div>
      <div id="fullDiffContent"></div>
    </div>
    <ul id="contextMenu"></ul><div id="dialogBacking"></div><div id="dialog"></div><div id="scrollShadow"></div>`;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]!);
}
