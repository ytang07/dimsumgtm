import { LIMITS, xLength, type Site } from "./limits";

export interface HashtagSuggestions { hashtags: string[]; xHashtags: string[] }

// Match whole tags, including non-English topics; punctuation isn't part of a tag.
const TAG = /(?:^|[^\p{L}\p{N}_])#([\p{L}\p{N}_]+)/gu;
const key = (s: string) => s.toLowerCase();

export function normalizeHashtags(tags: string[]): string[] {
  const out: string[] = [];
  for (const raw of tags) {
    const tag = `#${raw.trim().replace(/^#/, "")}`;
    if (!/^#[\p{L}\p{N}_]+$/u.test(tag) || !/[\p{L}_]/u.test(tag)) continue;
    if (!out.some((t) => key(t) === key(tag))) out.push(tag);
  }
  return out;
}

/** Append suggestions without rewriting user text, repeating tags or exceeding the site's budget. */
export function appendHashtags(caption: string, tags: string[], site: "main" | Site | readonly Site[] = "main"): string {
  // An inherited caption must fit every selected site, whose length rules can differ.
  // With no inheriting targets, keep the existing Instagram-friendly main default.
  const sites: readonly Site[] = typeof site === "string" ? [site === "main" ? "instagram" : site] : site.length ? site : ["instagram"];
  const fits = (text: string) => sites.every((s) => (s === "x" ? xLength(text) : [...text].length) <= LIMITS[s].caption);
  if (!fits(caption)) return caption;
  const seen = new Set([...caption.matchAll(TAG)].map((m) => key(`#${m[1]}`)));
  const maxTags = sites.includes("x") ? 2 : 3;
  let out = caption;
  let added = false;
  for (const tag of normalizeHashtags(tags)) {
    if (seen.size >= maxTags) break;
    if (seen.has(key(tag))) continue;
    const next = `${out}${out ? (added ? " " : /\s$/.test(out) ? "" : "\n\n") : ""}${tag}`;
    if (!fits(next)) continue;
    out = next;
    seen.add(key(tag));
    added = true;
  }
  return out;
}
