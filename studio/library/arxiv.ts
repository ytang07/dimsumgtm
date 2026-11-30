import { JSDOM } from "jsdom";
import { toPng } from "../assets";
import type { ReadResult } from "../types";
import { ReadError } from "./errors";
import { readPdf } from "./pdf";

const MAX_IMAGES = 30;
const MIN_W = 300;
const MIN_H = 200;
const NEW_ID = /^\d{4}\.\d{4,5}$/;
const OLD_ID = /^[a-z-]+(\.[A-Z]{2})?\/\d{7}$/;

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

export function parseArxivId(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.hostname !== "arxiv.org" && u.hostname !== "www.arxiv.org") return null;
  const m = u.pathname.replace(/\/+$/, "").match(/^\/(?:abs|pdf|html)\/(.+?)$/);
  if (!m) return null;
  const id = m[1].replace(/\.pdf$/, "").replace(/v\d+$/, "");
  return NEW_ID.test(id) || OLD_ID.test(id) ? id : null;
}

async function get(url: string): Promise<Response> {
  try {
    return await fetch(url, { headers: { "user-agent": "agent-hub-studio" }, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new ReadError("Couldn't reach arXiv. Try again in a moment.");
  }
}

export async function readArxiv(id: string, opts: { base?: string; apiBase?: string } = {}): Promise<ReadResult> {
  const base = opts.base ?? "https://arxiv.org";
  const apiBase = opts.apiBase ?? "https://export.arxiv.org";
  const origin = `https://arxiv.org/abs/${id}`;

  const api = await get(`${apiBase}/api/query?id_list=${encodeURIComponent(id)}`);
  if (!api.ok) throw new ReadError(`arXiv returned ${api.status}.`);
  const feed = new JSDOM(await api.text(), { contentType: "text/xml" }).window.document;
  const entry = feed.querySelector("entry");
  if (!entry) throw new ReadError(`arXiv has no paper with id ${id}.`);
  const title = clean(entry.querySelector("title")?.textContent);
  const authors = Array.from(entry.querySelectorAll("author > name")).map((n) => clean(n.textContent)).filter(Boolean);
  const ms = Date.parse(clean(entry.querySelector("published")?.textContent));
  const publishedAt = Number.isNaN(ms) ? null : ms;

  const fromPdf = async (): Promise<ReadResult> => {
    const pdf = await get(`${base}/pdf/${id}`);
    if (!pdf.ok) throw new ReadError(`arXiv returned ${pdf.status}.`);
    const r = await readPdf(Buffer.from(await pdf.arrayBuffer()), origin);
    return { ...r, kind: "arxiv", origin, title: title || r.title, authors, publishedAt };
  };

  const page = await get(`${base}/html/${id}`);
  if (page.status === 404) return fromPdf();
  if (!page.ok) throw new ReadError(`arXiv returned ${page.status}.`);

  const pageUrl = page.url || `${base}/html/${id}`;
  const doc = new JSDOM(await page.text(), { url: pageUrl }).window.document;

  const headingOf = (section: Element | null): string | null => {
    const h = section && Array.from(section.children).find((c) => c.matches(".ltx_title, h2, h3"));
    return h ? clean(h.textContent) || null : null;
  };
  let blocks = Array.from(doc.querySelectorAll(".ltx_para"));
  if (!blocks.length) blocks = Array.from(doc.querySelectorAll("section p"));
  const paragraphs: ReadResult["paragraphs"] = [];
  for (const el of blocks) {
    if (el.closest("figure") || el.parentElement?.closest(".ltx_para")) continue;
    const text = clean(el.textContent);
    if (text) paragraphs.push({ section: headingOf(el.closest("section")), text });
  }
  if (!paragraphs.length) return fromPdf(); // an HTML version that failed to convert

  const images: ReadResult["images"] = [];
  const seen = new Set<string>();
  for (const fig of Array.from(doc.querySelectorAll("figure.ltx_figure"))) {
    // Figures are an <img>, or an <object data="x.svg"> when arXiv embeds them as SVG.
    const src = fig.querySelector("img[src]")?.getAttribute("src") ?? fig.querySelector("object[data]")?.getAttribute("data");
    if (!src || src.startsWith("data:")) continue;
    if (images.length >= MAX_IMAGES) break;
    let abs: string;
    try { abs = new URL(src, pageUrl).href; } catch { continue; }
    if (seen.has(abs)) continue;
    seen.add(abs);
    try {
      const res = await get(abs);
      if (!res.ok) continue;
      const { png, width, height } = await toPng(Buffer.from(await res.arrayBuffer()));
      if (width < MIN_W || height < MIN_H) continue;
      images.push({ bytes: png, caption: clean(fig.querySelector("figcaption")?.textContent) || null });
    } catch { /* a figure that won't download or convert is just skipped */ }
  }

  return { kind: "arxiv", origin, title: title || clean(doc.title) || id, authors, publishedAt, paragraphs, images };
}
