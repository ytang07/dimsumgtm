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
export function appendHashtags(caption: string, tags: string[], site: "main" | Site = "main"): string {
  const seen = new Set([...caption.matchAll(TAG)].map((m) => key(`#${m[1]}`)));
  const maxTags = site === "x" ? 2 : 3;
  const length = site === "x" ? xLength : (s: string) => [...s].length;
  const limit = site === "main" ? LIMITS.instagram.caption : LIMITS[site].caption;
  let out = caption;
  let added = false;
  for (const tag of normalizeHashtags(tags)) {
    if (seen.size >= maxTags) break;
    if (seen.has(key(tag))) continue;
    const next = `${out}${out ? (added ? " " : /\s$/.test(out) ? "" : "\n\n") : ""}${tag}`;
    if (length(next) > limit) continue;
    out = next;
    seen.add(key(tag));
    added = true;
  }
  return out;
}
