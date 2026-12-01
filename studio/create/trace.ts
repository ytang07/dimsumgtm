import { findUntracedNumbers, numbersIn } from "../../server/report/trace";
import type { Claim, Passage, Slide } from "../types";
import { LAYOUTS } from "../templates/layouts";

// Every string in the slots except the closing credits, which name sources rather than claim anything.
export function slotText(slots: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  Object.entries(slots).forEach(([k, v]) => k !== "credits" && walk(v));
  return out.join("\n");
}

export const headingOf = (s: Slide) => {
  const v = ["heading", "hook", "value", "quote", "caption", "cta"].map((k) => s.slots[k]).find((x) => typeof x === "string" && x.trim());
  return (v as string | undefined) ?? s.layout;
};

const normQuote = (s: string) =>
  s.toLowerCase().replace(/[“”„‟″«»]/g, '"').replace(/[‘’‚‛′]/g, "'").replace(/\s+/g, " ").trim();

// The quoted part of a claim if it has one, else the whole claim, without the outer quote marks.
function quotedPart(text: string): string {
  const n = normQuote(text);
  const inner = /"([^"]+)"/.exec(n)?.[1] ?? n;
  return inner.replace(/^['"\s]+|['"\s]+$/g, "").trim();
}

function reasonFor(claim: Claim, linked: Passage[], slideText: string): string | null {
  if (!claim.passageIds.length || !linked.length) return "No source passage";
  const known = numbersIn(linked.map((p) => p.text).join("\n"));
  const untraced = findUntracedNumbers(claim.text, [known]);
  if (untraced.length) return `Number not in source: ${untraced[0]}`;
  if (claim.kind === "comparison" && claim.passageIds.length < 2) {
    // One passage can carry both sides: fine when the claim states at least two figures and all of them are in it.
    const text = `${claim.text}\n${slideText}`;
    const both = numbersIn(text).length >= 2 && !findUntracedNumbers(text, [known]).length;
    if (!both) return "Comparison needs a source for each side";
  }
  if (claim.kind === "quote") {
    const q = quotedPart(claim.text);
    if (!q || !linked.some((p) => normQuote(p.text).includes(q))) return "Quote not found in source";
  }
  return null;
}

const flagged = (text: string, reason: string): Claim => ({ text, kind: "fact", passageIds: [], status: "flagged", reason, keptAt: null });

/**
 * Traces the claims behind one piece of text (a slide, an infographic point): each claim against its passages, then every number
 * in the text against the passages the claims link. `fallback` names the piece when a factual piece has no claim at all.
 */
export function traceClaims(claims: Claim[], text: string, passages: Map<number, Passage>, fallback: string | null): Claim[] {
  const linkedOf = (c: Claim) => c.passageIds.map((id) => passages.get(id)).filter((p): p is Passage => !!p);
  let out = claims.map((c): Claim => {
    if (c.status === "kept") return c;
    const reason = reasonFor(c, linkedOf(c), text);
    return { ...c, status: reason ? "flagged" : "traced", reason };
  });
  if (!out.length && fallback != null) out = [flagged(fallback, "No source passage")];

  // Numbers in the text must be in a passage that some claim links.
  const known = numbersIn([...new Set(claims.flatMap((c) => c.passageIds))].map((id) => passages.get(id)?.text ?? "").join("\n"));
  const untraced = findUntracedNumbers(text, [known]);
  if (untraced.length) {
    const reason = `Number not in source: ${untraced[0]}`;
    const i = out.findIndex((c) => c.status !== "kept");
    if (i >= 0) {
      if (out[i].status !== "flagged") out[i] = { ...out[i], status: "flagged", reason };
    } else if (!out.length) out = [flagged(fallback ?? text.slice(0, 60), reason)];
  }
  return out;
}

export function checkSlides(slides: Slide[], passages: Map<number, Passage>): Slide[] {
  return slides.map((slide) => ({
    ...slide,
    claims: traceClaims(slide.claims, slotText(slide.slots), passages, LAYOUTS[slide.layout]?.factual ? headingOf(slide) : null),
  }));
}
