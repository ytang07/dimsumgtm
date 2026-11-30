import { findUntracedNumbers, numbersIn } from "../../server/report/trace";
import type { Claim, Passage, Slide } from "../types";
import { LAYOUTS } from "../templates/layouts";

// Every string in the slots except the closing credits, which name sources rather than claim anything.
function slotText(slots: Record<string, unknown>): string {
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

export function checkSlides(slides: Slide[], passages: Map<number, Passage>): Slide[] {
  return slides.map((slide) => {
    const linkedOf = (c: Claim) => c.passageIds.map((id) => passages.get(id)).filter((p): p is Passage => !!p);
    let claims = slide.claims.map((c): Claim => {
      if (c.status === "kept") return c;
      const reason = reasonFor(c, linkedOf(c), slotText(slide.slots));
      return { ...c, status: reason ? "flagged" : "traced", reason };
    });
    if (!claims.length && LAYOUTS[slide.layout]?.factual) claims = [flagged(headingOf(slide), "No source passage")];

    // Numbers in the slide's text must be in a passage that some claim on the slide links.
    const known = numbersIn([...new Set(slide.claims.flatMap((c) => c.passageIds))].map((id) => passages.get(id)?.text ?? "").join("\n"));
    const untraced = findUntracedNumbers(slotText(slide.slots), [known]);
    if (untraced.length) {
      const reason = `Number not in source: ${untraced[0]}`;
      const i = claims.findIndex((c) => c.status !== "kept");
      if (i >= 0) {
        if (claims[i].status !== "flagged") claims[i] = { ...claims[i], status: "flagged", reason };
      } else if (!claims.length) claims = [flagged(headingOf(slide), reason)];
    }
    return { ...slide, claims };
  });
}
