import type { Passage, Source, SourceImage } from "../types";

const header = (s: Source) =>
  `## Source: "${s.title}"${s.authors.length ? ` by ${s.authors.join(", ")}` : ""} (${s.kind}${s.mine ? ", Yujian's own" : ""})`;
const passageLine = (s: Source, p: Passage) => `[P${p.id}] (${p.section ? `${s.title}, ${p.section}` : s.title}) ${p.text}`;
const imageLine = (i: SourceImage) => `[I${i.id}] ${[i.caption, i.description].filter(Boolean).join(" — ") || "(no caption)"}`;
const cost = (line: string) => line.length + 1; // with its newline

// Each source gets an equal share of the budget; a source that needs less passes the rest on.
export function buildSourceContext(sources: Source[], passages: Passage[], images: SourceImage[], budgetChars = 150_000): { text: string; note: string | null } {
  const blocks = sources.map((s) => {
    const head = header(s);
    const imgs = images.filter((i) => i.sourceId === s.id).map(imageLine);
    const ps = passages.filter((p) => p.sourceId === s.id).map((p) => passageLine(s, p));
    const need = 2 + cost(head) + [...imgs, ...ps].reduce((n, l) => n + cost(l), 0); // 2 for the gap between sources
    return { source: s, head, imgs, ps, need, share: 0 };
  });

  let left = budgetChars;
  [...blocks].sort((a, b) => a.need - b.need).forEach((b, i, all) => {
    b.share = Math.min(b.need, Math.floor(left / (all.length - i)));
    left -= b.share;
  });

  const cuts: string[] = [];
  const text = blocks
    .map((b) => {
      let used = 2 + cost(b.head);
      const take = (lines: string[]) => {
        const kept: string[] = [];
        for (const l of lines) {
          if (used + cost(l) > b.share) break;
          used += cost(l);
          kept.push(l);
        }
        return kept;
      };
      const imgs = take(b.imgs);
      const ps = take(b.ps);
      if (ps.length < b.ps.length) cuts.push(`Read the first ${ps.length} of ${b.ps.length} passages of "${b.source.title}".`);
      return used <= b.share ? [b.head, ...imgs, ...ps].join("\n") : "";
    })
    .filter(Boolean)
    .join("\n\n");
  return { text, note: cuts.length ? cuts.join(" ") : null };
}
