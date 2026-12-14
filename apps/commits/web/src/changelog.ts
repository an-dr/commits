/** One Keep a Changelog category block inside a release (Added, Changed, Fixed, etc.). */
export interface ChangelogSection {
  readonly kind: string;
  readonly items: readonly string[];
}

/** One release heading from CHANGELOG.md. */
export interface ChangelogRelease {
  readonly version: string;
  readonly date: string;
  readonly isUnreleased: boolean;
  readonly sections: readonly ChangelogSection[];
}

const RELEASE_HEADING = /^##\s+\[([^\]]+)\](?:\s*-\s*(.+))?$/;
const SECTION_HEADING = /^###\s+(.+)$/;
const REFERENCE_LINK = /^\[[^\]]+\]:\s+\S+/;

/**
 * Parses Keep a Changelog markdown into structured releases.
 * Empty releases (such as an empty `[Unreleased]` section) are omitted.
 */
export function parseChangelog(markdown: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let currentRelease: {
    version: string;
    date: string;
    isUnreleased: boolean;
    sections: { kind: string; items: string[] }[];
  } | null = null;
  let currentSection: { kind: string; items: string[] } | null = null;

  const flushRelease = () => {
    if (!currentRelease) return;
    const nonEmpty = currentRelease.sections.filter((s) => s.items.length > 0);
    if (nonEmpty.length > 0) {
      releases.push({
        version: currentRelease.version,
        date: currentRelease.date,
        isUnreleased: currentRelease.isUnreleased,
        sections: nonEmpty,
      });
    }
    currentRelease = null;
    currentSection = null;
  };

  for (const rawLine of markdown.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (REFERENCE_LINK.test(trimmed)) {
      continue;
    }

    const releaseMatch = RELEASE_HEADING.exec(trimmed);
    if (releaseMatch) {
      flushRelease();
      const version = releaseMatch[1].trim();
      const date = (releaseMatch[2] ?? "").trim();
      currentRelease = {
        version,
        date,
        isUnreleased: version.toLowerCase() === "unreleased",
        sections: [],
      };
      continue;
    }

    if (!currentRelease) {
      continue;
    }

    const sectionMatch = SECTION_HEADING.exec(trimmed);
    if (sectionMatch) {
      currentSection = { kind: sectionMatch[1].trim(), items: [] };
      currentRelease.sections.push(currentSection);
      continue;
    }

    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      if (!currentSection) {
        currentSection = { kind: "Notes", items: [] };
        currentRelease.sections.push(currentSection);
      }
      currentSection.items.push(trimmed.slice(2).trim());
      continue;
    }

    if (trimmed !== "" && currentSection && currentSection.items.length > 0 && /^\s+/.test(rawLine)) {
      const last = currentSection.items.length - 1;
      currentSection.items[last] = `${currentSection.items[last]} ${trimmed}`;
    }
  }

  flushRelease();
  return releases;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders safe inline markdown used in CHANGELOG entries: `code`, **bold**,
 * and `[label](url)` links (only http/https URLs become clickable links).
 */
export function renderChangelogInline(text: string): string {
  const codeTokens: string[] = [];
  let work = text.replace(/`([^`]+)`/g, (_m, code: string) => {
    const index = codeTokens.length;
    codeTokens.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${index}\u0000`;
  });

  const linkTokens: string[] = [];
  work = work.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, rawUrl: string) => {
    const url = rawUrl.trim();
    const index = linkTokens.length;
    if (/^https?:\/\//i.test(url)) {
      linkTokens.push(
        `<a href="${escapeHtml(url)}" class="standaloneChangelogLink">${escapeHtml(label)}</a>`,
      );
    } else {
      linkTokens.push(escapeHtml(label));
    }
    return `\u0000LINK${index}\u0000`;
  });

  work = escapeHtml(work).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  work = work.replace(/\u0000LINK(\d+)\u0000/g, (_m, i: string) => linkTokens[Number(i)] ?? "");
  work = work.replace(/\u0000CODE(\d+)\u0000/g, (_m, i: string) => codeTokens[Number(i)] ?? "");
  return work;
}

function sectionTone(kind: string): string {
  const normalized = kind.trim().toLowerCase();
  if (normalized === "added") return "added";
  if (normalized === "changed") return "changed";
  if (normalized === "fixed") return "fixed";
  if (normalized === "removed" || normalized === "deprecated" || normalized === "security") return "removed";
  return "other";
}

function releaseDomId(version: string, index: number): string {
  const slug = version.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `changelog-rel-${slug || index}`;
}

/**
 * Scrollable Changelog modal dialog with a left-hand version TOC and scroll-spy.
 */
export class ChangelogDialog {
  private readonly dialog = document.createElement("dialog");
  private readonly tocButtons: HTMLButtonElement[] = [];
  private readonly releaseSections: HTMLElement[] = [];
  private contentPane: HTMLElement | null = null;
  private scrollRaf: number | null = null;

  constructor(
    markdown: string,
    private readonly openExternalUrl: (url: string) => void,
  ) {
    this.dialog.id = "standaloneChangelogDialog";
    this.dialog.setAttribute("aria-labelledby", "standaloneChangelogTitle");
    const releases = parseChangelog(markdown);
    this.dialog.append(this.buildContent(releases));
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) {
        this.close();
        return;
      }
      const link = (event.target as Element | null)?.closest<HTMLAnchorElement>("a.standaloneChangelogLink");
      if (link && link.href) {
        event.preventDefault();
        this.openExternalUrl(link.href);
      }
    });
    this.dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      this.close();
    });
    document.body.append(this.dialog);
  }

  public open(): void {
    this.dialog.showModal();
    if (this.contentPane) {
      this.contentPane.scrollTop = 0;
    }
    this.setActiveToc(0);
    this.tocButtons[0]?.focus();
  }

  public close(): void {
    if (!this.dialog.open || this.dialog.classList.contains("closing")) return;
    this.dialog.classList.add("closing");
    window.setTimeout(() => {
      this.dialog.classList.remove("closing");
      this.dialog.close();
    }, 130);
  }

  private setActiveToc(index: number): void {
    this.tocButtons.forEach((btn, i) => {
      const active = i === index;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-current", active ? "true" : "false");
    });
  }

  private syncActiveFromScroll(): void {
    const pane = this.contentPane;
    if (!pane || this.releaseSections.length === 0) return;
    const cutoff = pane.scrollTop + 48;
    let active = 0;
    for (let i = 0; i < this.releaseSections.length; i++) {
      if (this.releaseSections[i].offsetTop <= cutoff) {
        active = i;
      } else {
        break;
      }
    }
    this.setActiveToc(active);
  }

  private buildContent(releases: readonly ChangelogRelease[]): HTMLElement {
    const card = document.createElement("div");
    card.className = "standaloneChangelogCard";

    const latest = releases.find((r) => !r.isUnreleased);
    const subtitleText = latest
      ? `${releases.length} releases · latest v${latest.version}`
      : `${releases.length} releases`;

    const header = document.createElement("header");
    header.className = "standaloneChangelogHeader";
    header.innerHTML =
      `<div><h1 id="standaloneChangelogTitle">Changelog</h1>` +
      `<p class="standaloneChangelogSubtitle">${escapeHtml(subtitleText)}</p></div>` +
      `<button type="button" class="standaloneSettingsClose" aria-label="Close changelog">×</button>`;
    header.querySelector(".standaloneSettingsClose")!.addEventListener("click", () => this.close());

    const body = document.createElement("div");
    body.className = "standaloneChangelogBody";

    const toc = document.createElement("nav");
    toc.className = "standaloneChangelogToc";
    toc.setAttribute("aria-label", "Changelog versions");

    const content = document.createElement("div");
    content.className = "standaloneChangelogContent";
    this.contentPane = content;

    if (releases.length === 0) {
      const empty = document.createElement("p");
      empty.className = "standaloneChangelogEmpty";
      empty.textContent = "No changelog entries available.";
      content.append(empty);
    } else {
      releases.forEach((release, index) => {
        const id = releaseDomId(release.version, index);
        const tocBtn = document.createElement("button");
        tocBtn.type = "button";
        tocBtn.className = "standaloneChangelogTocItem";
        tocBtn.dataset.target = id;
        const label = release.isUnreleased ? release.version : `v${release.version}`;
        tocBtn.innerHTML =
          `<span class="standaloneChangelogTocVersion">${escapeHtml(label)}</span>` +
          (release.date ? `<span class="standaloneChangelogTocDate">${escapeHtml(release.date)}</span>` : "");
        tocBtn.addEventListener("click", () => {
          this.setActiveToc(index);
          const target = this.releaseSections[index];
          if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
          }
        });
        this.tocButtons.push(tocBtn);
        toc.append(tocBtn);

        const article = document.createElement("article");
        article.className = "standaloneChangelogRelease";
        article.id = id;
        const groupsHtml = release.sections
          .map(
            (section) =>
              `<div class="standaloneChangelogGroup">` +
              `<h3 class="standaloneChangelogBadge tone-${sectionTone(section.kind)}">${escapeHtml(section.kind)}</h3>` +
              `<ul class="standaloneChangelogList">` +
              section.items.map((item) => `<li>${renderChangelogInline(item)}</li>`).join("") +
              `</ul></div>`,
          )
          .join("");
        article.innerHTML =
          `<div class="standaloneChangelogReleaseHead">` +
          `<h2>${escapeHtml(label)}</h2>` +
          (release.isUnreleased
            ? `<span class="standaloneChangelogTag">Next</span>`
            : release.date
              ? `<time class="standaloneChangelogDate">${escapeHtml(release.date)}</time>`
              : "") +
          `</div>${groupsHtml}`;
        this.releaseSections.push(article);
        content.append(article);
      });
    }

    content.addEventListener("scroll", () => {
      if (this.scrollRaf !== null) return;
      this.scrollRaf = window.requestAnimationFrame(() => {
        this.scrollRaf = null;
        this.syncActiveFromScroll();
      });
    });

    body.append(toc, content);
    card.append(header, body);
    return card;
  }
}
