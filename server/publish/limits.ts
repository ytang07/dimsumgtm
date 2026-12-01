import type { MediaKind } from "./media";

export type Site = "instagram" | "x" | "linkedin";

export const LIMITS = {
  instagram: { caption: 2200, hashtags: 30, items: 20 },
  x: { caption: 280, images: 4 },
  linkedin: { caption: 3000, images: 20 },
} as const;

const URL_RE = /https?:\/\/\S+/g;
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦　-〿]/u;

// X's weighted length: a link counts as 23, CJK and other wide characters as 2.
export function xLength(text: string): number {
  let n = 0;
  const rest = text.replace(URL_RE, () => {
    n += 23;
    return "";
  });
  for (const ch of rest) n += WIDE.test(ch) ? 2 : 1;
  return n;
}

const num = (n: number) => n.toLocaleString("en-US");

export function checkTarget(site: Site, input: { caption: string; title?: string; media: { kind: MediaKind; mime?: string }[] }): string[] {
  const { caption, media } = input;
  const images = media.filter((m) => m.kind === "image").length;
  const videos = media.filter((m) => m.kind === "video").length;
  const pdfs = media.filter((m) => m.kind === "pdf").length;
  const gifs = media.filter((m) => m.mime === "image/gif").length;
  // X and LinkedIn play a GIF only when it's the post's only media.
  const lonelyGif = gifs > 0 && media.length > 1;
  const p: string[] = [];
  if (!caption.trim() && !media.length) return ["Add a caption or media."];

  if (site === "x") {
    const len = xLength(caption);
    if (len > LIMITS.x.caption) p.push(`X allows ${LIMITS.x.caption} characters; this is ${num(len)}.`);
    if (pdfs) p.push("X doesn't take PDFs.");
    else if (lonelyGif) p.push("X takes one GIF on its own, with no other images or video.");
    else if (images && videos) p.push("X allows images or one video, not both.");
    else if (images > LIMITS.x.images) p.push(`X allows up to ${LIMITS.x.images} images.`);
    else if (videos > 1) p.push("X allows one video.");
  }

  if (site === "instagram") {
    const L = LIMITS.instagram;
    if (!images && !videos) p.push(pdfs ? "Instagram doesn't take PDFs." : "Instagram needs at least one image or video.");
    else if (pdfs) p.push("Instagram doesn't take PDFs.");
    else if (gifs) p.push("Instagram doesn't take GIFs. Publish the MP4 instead.");
    if (media.length > L.items) p.push(`Instagram allows up to ${L.items} items.`);
    if ([...caption].length > L.caption) p.push(`Instagram allows ${num(L.caption)} characters; this is ${num([...caption].length)}.`);
    const tags = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
    if (tags > L.hashtags) p.push(`Instagram allows ${L.hashtags} hashtags; this has ${tags}.`);
  }

  if (site === "linkedin") {
    const L = LIMITS.linkedin;
    if ([...caption].length > L.caption) p.push(`LinkedIn allows ${num(L.caption)} characters; this is ${num([...caption].length)}.`);
    // The LinkedIn web composer (checked 2026-11-28) takes images or video, not documents.
    if (pdfs) p.push("LinkedIn's composer doesn't take PDFs.");
    else if (lonelyGif) p.push("LinkedIn takes one GIF on its own, with no other images or video.");
    else if (images && videos) p.push("LinkedIn takes images or one video, not both.");
    else if (videos > 1) p.push("LinkedIn allows one video.");
    else if (images > L.images) p.push(`LinkedIn allows up to ${L.images} images.`);
  }
  return p;
}
