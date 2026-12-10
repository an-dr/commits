import { escapeHtml } from "./html";

/*
 * A small Markdown renderer for commit messages: the subset people write in
 * them -- paragraphs, headings, lists, quotes, fenced code, inline code,
 * emphasis, and links. Every piece of text is escaped before any markup is
 * added, so a message can never inject HTML; links accept only http(s).
 */

/** Emphasis on plain text, escaped first so the markers are the only markup. */
function renderEmphasis(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/__([^_]+)__/g, "<strong>$1</strong>")
    .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?![*\w])/g, "$1<em>$2</em>")
    .replace(/(^|[^_\w])_([^_\s][^_]*?)_(?![_\w])/g, "$1<em>$2</em>");
}

/**
 * Inline spans on one line. Code spans and links are cut out of the raw text
 * first, so code stays literal and a URL is matched before escaping changes it.
 */
function renderInline(text: string): string {
  const token = /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let html = "";
  let last = 0;
  for (let match = token.exec(text); match !== null; match = token.exec(text)) {
    html += renderEmphasis(text.slice(last, match.index));
    if (match[1] !== undefined) {
      html += `<code>${escapeHtml(match[1])}</code>`;
    } else {
      const url = escapeHtml(match[3]);
      html += `<a href="${url}" title="${url}">${renderEmphasis(match[2])}</a>`;
    }
    last = token.lastIndex;
  }
  return html + renderEmphasis(text.slice(last));
}

type ListKind = "ul" | "ol";

/** Renders a commit message body as HTML, block by block. */
export function renderMarkdown(source: string): string {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let paragraph: string[] = [];
  let list: { kind: ListKind; items: string[] } | null = null;
  let quote: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length > 0) {
      out.push(`<p>${paragraph.map(renderInline).join("<br>")}</p>`);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list !== null) {
      out.push(`<${list.kind}>${list.items.map((item) => `<li>${renderInline(item)}</li>`).join("")}</${list.kind}>`);
      list = null;
    }
  };
  const flushQuote = () => {
    if (quote.length > 0) {
      out.push(`<blockquote>${quote.map(renderInline).join("<br>")}</blockquote>`);
      quote = [];
    }
  };
  const flushAll = () => {
    flushParagraph();
    flushList();
    flushQuote();
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = /^\s*```/.exec(line);
    if (fence !== null) {
      flushAll();
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) {
        code.push(lines[i]);
        i++;
      }
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (line.trim() === "") {
      flushAll();
    } else if (heading !== null) {
      flushAll();
      const level = Math.min(heading[1].length + 2, 6);
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
    } else if (bullet !== null || numbered !== null) {
      flushParagraph();
      flushQuote();
      const kind: ListKind = bullet !== null ? "ul" : "ol";
      if (list !== null && list.kind !== kind) {
        flushList();
      }
      list ??= { kind, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (quoted !== null) {
      flushParagraph();
      flushList();
      quote.push(quoted[1]);
    } else if (list !== null && /^\s+\S/.test(line)) {
      // An indented line continues the list item above it.
      list.items[list.items.length - 1] += " " + line.trim();
    } else {
      flushList();
      flushQuote();
      paragraph.push(line);
    }
  }
  flushAll();
  return out.join("");
}
