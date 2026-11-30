import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import { chromium, type Browser } from "playwright-core";
import { toPng } from "../assets";
import type { ReadResult } from "../types";
import { ReadError } from "./errors";

const MAX_IMAGES = 30;
const MIN_W = 300;
const MIN_H = 200;
const MIN_TEXT = 300;
const NO_ARTICLE = "Couldn't find an article on this page. It may need a sign-in.";

export async function readBlog(url: string, opts: { launch?: () => Promise<Browser> } = {}): Promise<ReadResult> {
  const browser = await (opts.launch ?? (() => chromium.launch({ channel: "chrome", headless: true })))();
  try {
    const context = await browser.newContext({ userAgent: "agent-hub-studio" });
    const page = await context.newPage();
    let response;
    try {
      response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {});
    } catch {
      throw new ReadError("Couldn't open this page. Check the link and try again.");
    }
    if (response && !response.ok()) throw new ReadError(`The page returned ${response.status()}.`);

    const html = await page.content();
    const dom = new JSDOM(html, { url: page.url() });
    const doc = dom.window.document;
    const article = new Readability(doc.cloneNode(true) as Document).parse();
    if (!article || (article.textContent ?? "").trim().length < MIN_TEXT) throw new ReadError(NO_ARTICLE);

    const body = new JSDOM(article.content ?? "", { url: page.url() }).window.document;
    const paragraphs: ReadResult["paragraphs"] = [];
    let section: string | null = null;
    for (const el of body.querySelectorAll("h2, h3, p, li, blockquote")) {
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim();
      if (!text) continue;
      if (/^H[23]$/.test(el.tagName)) { section = text; continue; }
      if (el.parentElement?.closest("p, li, blockquote")) continue; // the outer element already carries this text
      paragraphs.push({ section, text });
    }
    if (!paragraphs.length) throw new ReadError(NO_ARTICLE); // text only in code, tables or loose spans

    const images: ReadResult["images"] = [];
    const seen = new Set<string>();
    for (const img of Array.from(body.querySelectorAll("img"))) {
      if (images.length >= MAX_IMAGES) break;
      const src = img.getAttribute("src");
      if (!src || src.startsWith("data:")) continue;
      let abs: string;
      try { abs = new URL(src, page.url()).href; } catch { continue; }
      if (seen.has(abs)) continue;
      seen.add(abs);
      try {
        const res = await context.request.get(abs);
        if (!res.ok()) continue;
        const { png, width, height } = await toPng(await res.body());
        if (width < MIN_W || height < MIN_H) continue;
        const caption = img.closest("figure")?.querySelector("figcaption")?.textContent?.replace(/\s+/g, " ").trim() || img.getAttribute("alt")?.trim() || null;
        images.push({ bytes: png, caption });
      } catch { /* an image that won't download or convert is just skipped */ }
    }

    const meta = (sel: string) => doc.querySelector(sel)?.getAttribute("content")?.trim() || null;
    const byline = article.byline?.replace(/^by\s+/i, "").trim();
    const author = byline || meta('meta[name="author"]');
    const dateStr = meta('meta[property="article:published_time"]') ?? doc.querySelector("time[datetime]")?.getAttribute("datetime") ?? null;
    const ms = dateStr ? Date.parse(dateStr) : NaN;

    return {
      kind: "blog",
      origin: url,
      title: article.title?.trim() || doc.title.trim() || url,
      authors: author ? [author] : [],
      publishedAt: Number.isNaN(ms) ? null : ms,
      paragraphs,
      images,
    };
  } finally {
    await browser.close();
  }
}
