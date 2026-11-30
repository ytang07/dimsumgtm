import { createHash } from "node:crypto";
import { toPng } from "../assets";
import type { ReadResult } from "../types";
import { ReadError } from "./errors";
import { readPdf } from "./pdf";

const stripExt = (name: string) => name.replace(/\.[^./\\]+$/, "");

function readText(text: string, origin: string, name: string): ReadResult {
  const paragraphs: ReadResult["paragraphs"] = [];
  let section: string | null = null;
  let title: string | null = null;
  for (const block of text.replace(/\r\n?/g, "\n").split(/\n\s*\n/)) {
    const t = block.trim();
    if (!t) continue;
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(t);
    if (h && !t.includes("\n")) {
      section = h[1];
      title ??= h[1];
      continue;
    }
    paragraphs.push({ section, text: t });
  }
  if (!paragraphs.length) throw new ReadError("This file has no text to read.");
  return { kind: "file", origin, title: title ?? (stripExt(name) || name), authors: [], publishedAt: null, paragraphs, images: [] };
}

export async function readUpload(bytes: Buffer, mime: string, name: string): Promise<ReadResult> {
  const origin = `file:${createHash("sha256").update(bytes).digest("hex")}`;
  if (mime === "application/pdf") return readPdf(bytes, origin);
  if (mime === "text/markdown" || mime === "text/plain") return readText(bytes.toString("utf8"), origin, name);
  if (mime.startsWith("image/")) {
    let png: Buffer;
    try { ({ png } = await toPng(bytes)); } catch { throw new ReadError("This image couldn't be read."); }
    return { kind: "file", origin, title: name, authors: [], publishedAt: null, paragraphs: [], images: [{ bytes: png, caption: name }] };
  }
  throw new ReadError("This file type isn't supported. Use a PDF, Markdown, text or image file.");
}
