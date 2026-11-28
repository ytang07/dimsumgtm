import { Marked, type Tokens } from "marked";

// Reports quote captions scraped from social sites, so raw HTML is shown as text and only http(s) links survive.
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeHref = (href: string) => (/^https?:\/\//i.test(href.trim()) ? href.trim() : null);

const md = new Marked({
  gfm: true,
  renderer: {
    html(token: Tokens.HTML | Tokens.Tag) {
      return esc(token.text);
    },
    link(this: any, token: Tokens.Link) {
      const inner = this.parser.parseInline(token.tokens);
      const href = safeHref(token.href);
      return href ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : inner;
    },
    image(token: Tokens.Image) {
      return esc(token.text || "");
    },
  },
});

export function renderMarkdown(markdown: string): string {
  return md.parse(markdown, { async: false }) as string;
}
