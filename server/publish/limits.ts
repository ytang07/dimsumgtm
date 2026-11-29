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

export function checkTarget(site: Site, input: { caption: string; title?: string; media: { kind: MediaKind }[] }): string[] {
  const { caption, media } = input;
  const images = media.filter((m) => m.kind === "image").length;
  const videos = media.filter((m) => m.kind === "video").length;
  const pdfs = media.filter((m) => m.kind === "pdf").length;
  const p: string[] = [];
  if (!caption.trim() && !media.length) return ["Add a caption or media."];

  if (site === "x") {
    const len = xLength(caption);
    if (len > LIMITS.x.caption) p.push(`X allows ${LIMITS.x.caption} characters; this is ${num(len)}.`);
    if (pdfs) p.push("X doesn't take PDFs.");
    else if (images && videos) p.push("X allows images or one video, not both.");
    else if (images > LIMITS.x.images) p.push(`X allows up to ${LIMITS.x.images} images.`);
    else if (videos > 1) p.push("X allows one video.");
  }

  if (site === "instagram") {
    const L = LIMITS.instagram;
    if (!images && !videos) p.push(pdfs ? "Instagram doesn't take PDFs." : "Instagram needs at least one image or video.");
    else if (pdfs) p.push("Instagram doesn't take PDFs.");
    if (media.length > L.items) p.push(`Instagram allows up to ${L.items} items.`);
    if ([...caption].length > L.caption) p.push(`Instagram allows ${num(L.caption)} characters; this is ${num([...caption].length)}.`);
    const tags = caption.match(/#[\p{L}\p{N}_]+/gu)?.length ?? 0;
    if (tags > L.hashtags) p.push(`Instagram allows ${L.hashtags} hashtags; this has ${tags}.`);
  }

  if (site === "linkedin") {
    const L = LIMITS.linkedin;
    if ([...caption].length > L.caption) p.push(`LinkedIn allows ${num(L.caption)} characters; this is ${num([...caption].length)}.`);
    if ([images > 0, videos > 0, pdfs > 0].filter(Boolean).length > 1) p.push("LinkedIn takes images, one video or one PDF, not a mix.");
    else if (videos > 1) p.push("LinkedIn allows one video.");
    else if (pdfs > 1) p.push("LinkedIn allows one PDF.");
    else if (images > L.images) p.push(`LinkedIn allows up to ${L.images} images.`);
    else if (pdfs === 1 && !input.title?.trim()) p.push("Add a title for the PDF.");
  }
  return p;
}
