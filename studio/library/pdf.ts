import { createCanvas } from "@napi-rs/canvas";
import { toPng } from "../assets";
import type { ReadResult } from "../types";
import { ReadError } from "./errors";

const FIGURE = /^(Figure|Fig\.)\s*\d+[:.]/i;
const PAGE_NUMBER = /^\s*(page\s+)?\d{1,4}(\s*(of|\/)\s*\d{1,4})?\s*$/i;
const MAX_FIGURE_PAGES = 30;

interface Line { text: string; y: number; h: number }

async function loadPdfjs() {
  return import("pdfjs-dist/legacy/build/pdf.mjs");
}

// Group text items into lines by baseline, then lines into paragraphs by vertical gap.
function pageParagraphs(items: any[]): string[][] {
  const lines: Line[] = [];
  for (const it of items) {
    if (typeof it.str !== "string") continue;
    const y = it.transform[5];
    const h = Math.abs(it.height) || Math.abs(it.transform[3]) || 10;
    const line = lines.find((l) => Math.abs(l.y - y) < h * 0.5);
    if (line) line.text += it.str;
    else lines.push({ text: it.str, y, h });
  }
  // pdfjs emits items in reading order, so line order is already top to bottom.
  const out: string[][] = [];
  let cur: string[] = [];
  let prev: Line | null = null;
  for (const l of lines) {
    const text = l.text.replace(/\s+/g, " ").trim();
    if (!text || PAGE_NUMBER.test(text)) continue;
    if (prev && (prev.y - l.y > Math.max(prev.h, l.h) * 1.8 || prev.y < l.y)) {
      if (cur.length) out.push(cur);
      cur = [];
    }
    cur.push(text);
    prev = l;
  }
  if (cur.length) out.push(cur);
  return out;
}

export async function readPdf(bytes: Buffer, origin: string): Promise<ReadResult> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false, isEvalSupported: false });
  let doc;
  try {
    doc = await task.promise;
  } catch {
    await task.destroy().catch(() => {});
    throw new ReadError("This PDF couldn't be read.");
  }
  try {
    const paragraphs: ReadResult["paragraphs"] = [];
    const images: ReadResult["images"] = [];
    let firstLine: string | null = null;
    for (let n = 1; n <= doc.numPages; n++) {
      let page;
      let paras: string[][];
      try {
        page = await doc.getPage(n);
        paras = pageParagraphs((await page.getTextContent()).items as any[]);
      } catch {
        throw new ReadError("This PDF couldn't be read.");
      }
      if (n === 1) firstLine = paras[0]?.[0] ?? null;
      let caption: string | null = null;
      for (const lines of paras) {
        paragraphs.push({ section: null, text: lines.join(" ") });
        const i = lines.findIndex((l) => FIGURE.test(l));
        if (i >= 0 && caption === null) caption = lines.slice(i).join(" ");
      }
      if (caption !== null && images.length < MAX_FIGURE_PAGES) {
        const viewport = page.getViewport({ scale: 2 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        try {
          await page.render({ canvas: canvas as any, canvasContext: canvas.getContext("2d") as any, viewport }).promise;
          const { png } = await toPng(canvas.toBuffer("image/png"));
          images.push({ bytes: png, caption });
        } catch { /* a page that won't render just loses its figure */ }
      }
      page.cleanup();
    }
    if (!paragraphs.length) throw new ReadError("This PDF has no text to read. It may be a scan.");
    const meta = await doc.getMetadata().catch(() => null);
    const metaTitle = (meta?.info as any)?.Title;
    const title = (typeof metaTitle === "string" && metaTitle.trim()) || firstLine || "Untitled PDF";
    return { kind: "file", origin, title, authors: [], publishedAt: null, paragraphs, images };
  } finally {
    await task.destroy();
  }
}
