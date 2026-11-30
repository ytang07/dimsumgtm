// Browsers send an empty, generic or old-style type for some files (Markdown and fonts especially), so the name's extension decides.
const BY_EXT: Record<string, string> = { md: "text/markdown", markdown: "text/markdown", txt: "text/plain", ttf: "font/ttf", otf: "font/otf", woff2: "font/woff2" };

export const LOOSE_TYPES = [
  "application/octet-stream",
  "binary/octet-stream",
  "text/x-markdown",
  "application/x-font-ttf",
  "application/x-font-truetype",
  "application/x-font-otf",
  "application/x-font-opentype",
  "application/font-sfnt",
  "font/sfnt",
  "application/font-woff2",
  "font/x-woff2",
];

export function fileName(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  try {
    return decodeURIComponent(raw).slice(0, 200);
  } catch {
    return raw.slice(0, 200);
  }
}

// The request's type, or the one its file name implies when the type is missing or generic.
export function uploadMime(contentType: unknown, name: string | undefined): string {
  const mime = String(contentType ?? "").split(";")[0].trim().toLowerCase();
  if (mime && !LOOSE_TYPES.includes(mime)) return mime;
  const ext = /\.([a-z0-9]+)$/i.exec(name ?? "")?.[1].toLowerCase();
  return (ext && BY_EXT[ext]) || mime;
}
