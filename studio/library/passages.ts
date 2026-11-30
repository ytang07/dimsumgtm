export interface RawParagraph { section: string | null; text: string }

const MIN = 200;
const MAX = 1200;

// Last place a sentence ends within the first MAX characters; -1 if none.
function cutPoint(text: string): number {
  const head = text.slice(0, MAX + 1);
  let cut = -1;
  for (const m of head.matchAll(/[.?!] /g)) if (m.index! + 1 <= MAX) cut = m.index! + 1;
  const cjk = head.lastIndexOf("。", MAX - 1);
  if (cjk + 1 > cut) cut = cjk + 1;
  return cut;
}

function splitLong(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > MAX) {
    let cut = cutPoint(rest);
    if (cut <= 0) cut = MAX; // no sentence end at all: hard cut
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function splitPassages(paragraphs: RawParagraph[]): RawParagraph[] {
  const clean = paragraphs.map((p) => ({ section: p.section, text: p.text.replace(/\s+/g, " ").trim() })).filter((p) => p.text);
  const merged: RawParagraph[] = [];
  let carry: RawParagraph | null = null;
  for (const p of clean) {
    if (carry) {
      if (carry.section === p.section) p.text = `${carry.text} ${p.text}`;
      else merged.push(carry); // nothing to merge into in its own section
      carry = null;
    }
    if (p.text.length < MIN) carry = p;
    else merged.push(p);
  }
  if (carry) merged.push(carry);
  return merged.flatMap((p) => splitLong(p.text).map((text) => ({ section: p.section, text })));
}
