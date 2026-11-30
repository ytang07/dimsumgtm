import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import type { ModelProvider } from "../../server/providers/types";
import type { Rule, StudioSettings } from "../style/store";
import { LAYOUTS } from "../templates/layouts";
import type { Angle, Claim, LayoutId, Passage, Slide, Source } from "../types";
import { callTool, rulesText, ToolFailedError, zodProblem, type Parsed } from "./tool";
import { checkSlides } from "./trace";

export interface ScriptCtx {
  sourceText: string;
  rules: Rule[];
  settings: StudioSettings;
  passageIds: Set<number>;
  imageIds: Set<number>;
  sources: Source[];
  // Passage texts the claims are traced against.
  passages: Map<number, Passage>;
  // What Yujian asked for this piece when he picked the angle.
  note?: string;
}

// One slide as the model (or Yujian's editor) sends it; `n` is the slide's number before the change, absent for a new slide.
const SlideArg = z.object({
  n: z.number().int().nullish(),
  layout: z.string(),
  slots: z.record(z.string(), z.unknown()),
  figureImageId: z.number().int().nullish(),
  take: z.string().nullish(),
  claims: z.array(z.object({ text: z.string().trim().min(1), kind: z.enum(["fact", "comparison", "quote"]), passageIds: z.array(z.number()) })).default([]),
});
export const SlidesInput = z.array(SlideArg).min(2);
export type SlideInput = z.infer<typeof SlideArg>;
const Args = z.object({ slides: SlidesInput });

// A compact type for each layout's slots, e.g. `{ heading: string, items: string[2-5] }`.
function shape(s: any): string {
  if (s.type === "object") {
    const req = new Set<string>(s.required ?? []);
    return `{ ${Object.entries(s.properties ?? {}).map(([k, v]) => `${k}${req.has(k) ? "" : "?"}: ${shape(v)}`).join(", ")} }`;
  }
  if (s.type === "array") return `${shape(s.items)}[${s.minItems ?? 0}-${s.maxItems ?? "n"}]`;
  return String(s.type ?? "unknown");
}
const ids = Object.keys(LAYOUTS) as LayoutId[];
const layoutList = ids
  .map((id) => {
    const l = LAYOUTS[id];
    const notes = [l.needsFigure && "needs figureImageId", l.factual && "factual: needs claims", id === "closing" && "credits are filled in for you"].filter(Boolean);
    return `- ${id}: ${shape(z.toJSONSchema(l.slots))}${notes.length ? ` (${notes.join("; ")})` : ""}`;
  })
  .join("\n");

const slideSchema = (withN: boolean) => ({
  type: "object",
  properties: {
    ...(withN ? { n: { type: "number", description: "The slide's current number. Required for every existing slide; leave it out only for a new slide, such as the second half of a split." } } : {}),
    layout: { type: "string", enum: ids },
    slots: { type: "object", description: "The layout's slots, exactly as listed." },
    figureImageId: { type: "number", description: "An image id I<id> from the sources, without the I." },
    take: { type: "string", description: "Yujian's opinion for this slide, if the angle calls for one." },
    claims: {
      type: "array",
      items: {
        type: "object",
        properties: {
          text: { type: "string" },
          kind: { type: "string", enum: ["fact", "comparison", "quote"] },
          passageIds: { type: "array", items: { type: "number" }, description: "Passage ids P<id> the claim rests on, without the P." },
        },
        required: ["text", "kind", "passageIds"],
      },
    },
  },
  required: ["layout", "slots", "claims"],
});
const tool = (name: string, description: string, withN: boolean) => ({
  name,
  description,
  parameters: { type: "object", properties: { slides: { type: "array", items: slideSchema(withN) } }, required: ["slides"] },
});
const WRITE = tool("write_script", "Write the carousel slide by slide.", false);
const REVISE = tool("revise_slides", "Return the full revised slide list, every slide in order.", true);

const short = (authors: string[]) => (authors.length > 3 ? `${authors.slice(0, 3).join(", ")} et al.` : authors.join(", "));

// "Sources: …" naming every source that isn't Yujian's own, or null when they all are.
export function creditsLine(sources: Source[]): string | null {
  const credited = sources.filter((s) => !s.mine).map((s) => (s.authors.length ? `${s.title} — ${short(s.authors)}` : s.title));
  return credited.length ? `Sources: ${credited.join("; ")}` : null;
}

export function withCredits(slides: Slide[], sources: Source[]): Slide[] {
  const credits = creditsLine(sources);
  return slides.map((s) => {
    if (s.layout !== "closing") return s;
    const { credits: _old, ...slots } = s.slots;
    return { ...s, slots: credits ? { ...slots, credits } : slots };
  });
}

// Checks layouts, slots, figures and cover/closing order; claims start out traced, to be checked by `checkSlides`.
export function toSlides(raw: SlideInput[], ctx: Pick<ScriptCtx, "passageIds" | "imageIds">): Parsed<Slide[]> {
  const errors: string[] = [];
  const slides = raw.map((r, i): Slide => {
    const at = `slide ${i + 1}`;
    const layout = LAYOUTS[r.layout as LayoutId];
    let slots: Record<string, unknown> = r.slots;
    if (!layout) errors.push(`${at}: unknown layout "${r.layout}" (use one of ${ids.join(", ")})`);
    else {
      const parsed = layout.slots.safeParse(r.slots);
      if (parsed.success) slots = parsed.data as Record<string, unknown>;
      else errors.push(`${at}: invalid slots for ${r.layout}: ${zodProblem(parsed.error)}`);
      if (layout.needsFigure && r.figureImageId == null) errors.push(`${at}: the ${r.layout} layout needs a figureImageId`);
    }
    if (r.figureImageId != null && !ctx.imageIds.has(r.figureImageId)) errors.push(`${at}: unknown image id ${r.figureImageId}`);
    const claims = r.claims.map((c): Claim => ({ ...c, passageIds: [...new Set(c.passageIds)].filter((id) => ctx.passageIds.has(id)), status: "traced", reason: null, keptAt: null }));
    return { n: i + 1, layout: r.layout as LayoutId, slots, figureImageId: r.figureImageId ?? null, take: r.take?.trim() || null, claims, issues: [], changedInReview: false };
  });
  if (raw[0]?.layout !== "cover") errors.push("the first slide must use the cover layout");
  if (raw.at(-1)?.layout !== "closing") errors.push("the last slide must use the closing layout");
  return errors.length ? { ok: false, error: errors.join("; ") } : { ok: true, value: slides };
}

function scriptSystem(ctx: ScriptCtx, intro: string): string {
  const { min, max } = ctx.settings.slideCount;
  return [
    intro,
    "Each slide picks a layout and fills its slots with plain text. Never write markup or CSS.",
    `Keep each slide within ${ctx.settings.maxWordsPerSlide} words. Use ${min}-${max} slides; the first is a cover and the last is a closing slide.`,
    "Layouts and their slots:",
    layoutList,
    "Claims: every factual statement on a slide (a result, a number, a quote, \"paper X found Y\") is listed as a claim with the passage ids it rests on, written as numbers from the [P<id>] markers in the sources.",
    "Every number on a slide must appear in a passage its claims cite. A comparison cites a passage for each side. A quote is copied word for word from its passage.",
    "A figure is an image id from the [I<id>] markers.",
    "Takes: `take` is Yujian's own opinion (a hook, framing or the \"so what\"), shown as his opinion and never traced. It is optional. Only write one when the angle calls for it, and don't invent one to fill a slot. Keep facts out of takes.",
    "Points: a one-column list has exactly 3 points. Four points go in a grid (2×2). Two points are never enough: make them a comparison.",
    "A comparison of two things whose sides are short gets a take underneath: what the two mean together, in Yujian's voice. A comparison whose sides fill the card needs none.",
    "Yujian's style rules:",
    rulesText(ctx.rules),
  ].join("\n");
}

const parseWith = (ctx: ScriptCtx, then: (raw: SlideInput[], slides: Slide[]) => Parsed<Slide[]> = (_r, slides) => ({ ok: true, value: slides })) => (args: unknown): Parsed<Slide[]> => {
  const r = Args.safeParse(args);
  if (!r.success) return { ok: false, error: zodProblem(r.error) };
  const slides = toSlides(r.data.slides, ctx);
  return slides.ok ? then(r.data.slides, slides.value) : slides;
};

export async function writeScript(provider: ModelProvider, ctx: ScriptCtx, angle: Angle): Promise<Slide[]> {
  const user = [
    `Sources:\n\n${ctx.sourceText}`,
    "",
    `Angle: ${angle.hook}`,
    `For: ${angle.audience}`,
    `Argument: ${angle.argument}`,
    `About ${angle.slideCount} slides.`,
    ...(ctx.note ? [`Yujian's note for this piece: ${ctx.note}`] : []),
  ].join("\n");
  const slides = await callTool(provider, {
    system: scriptSystem(ctx, "You write a LinkedIn carousel script in English for Yujian, slide by slide, from the sources you're given."),
    user,
    tool: WRITE,
    maxTokens: 8000,
    failure: "Couldn't get a usable script from the model",
    parse: parseWith(ctx),
  });
  return checkSlides(withCredits(slides, ctx.sources), ctx.passages);
}

const withoutCredits = ({ credits: _c, ...slots }: Record<string, unknown>) => slots;
const claimKey = (s: Pick<Slide, "claims">, withPassages: boolean) => s.claims.map((c) => (withPassages ? [c.text, c.kind, c.passageIds] : c.text));

// A keep covers what Yujian saw: an edited slide's kept claims go back through the check, an untouched one keeps them.
export function carryKept(old: Slide[], from: (number | null | undefined)[], next: Slide[]): Slide[] {
  return next.map((s, i) => {
    const o = old.find((x) => x.n === from[i]);
    const same = o && isDeepStrictEqual(withoutCredits(o.slots), withoutCredits(s.slots)) && isDeepStrictEqual(claimKey(o, true), claimKey(s, true));
    return same ? { ...s, claims: o.claims } : s;
  });
}

export class RevisionRefusedError extends Error {
  // The slides as they were before the revision.
  constructor(message: string, readonly slides: Slide[]) {
    super(message);
  }
}

const unchanged = (o: Slide, r: SlideInput, s: Slide) =>
  o.layout === s.layout && isDeepStrictEqual(withoutCredits(o.slots), withoutCredits(s.slots)) && (o.take ?? null) === (r.take?.trim() || null) && isDeepStrictEqual(claimKey(o, false), claimKey(s, false));

// With a target list, every other slide must come back exactly as it was; a target slide may become 1-2 slides.
function guardTargets(old: Slide[], target: number[], raw: SlideInput[], slides: Slide[]): Parsed<Slide[]> {
  const errors: string[] = [];
  const only = `only slide${target.length === 1 ? "" : "s"} ${target.join(", ")} may change`;
  const known = new Set(old.map((o) => o.n));
  const seen = new Set<number>();
  raw.forEach((r) => {
    if (r.n == null) return;
    if (!known.has(r.n)) errors.push(`there is no slide ${r.n}; leave n out for a new slide`);
    else if (seen.has(r.n)) errors.push(`slide ${r.n} appears twice`);
    seen.add(r.n);
  });
  const out = slides.map((s, i) => {
    const n = raw[i].n;
    const o = n != null && !target.includes(n) ? old.find((x) => x.n === n) : undefined;
    if (!o) return s;
    if (!unchanged(o, raw[i], s)) errors.push(`slide ${n} was changed, but ${only}; return it exactly as it was`);
    return o;
  });
  for (const o of old) if (!target.includes(o.n) && !seen.has(o.n)) errors.push(`slide ${o.n} is missing, but ${only}; return it exactly as it was, with its n`);
  const revised = raw.filter((r) => r.n == null || target.includes(r.n)).length;
  if (revised > target.length * 2) errors.push("each revised slide may become at most 2 slides");
  return errors.length ? { ok: false, error: errors.join("; ") } : { ok: true, value: out };
}

const forModel = (slides: Slide[]) =>
  JSON.stringify(slides.map((s) => ({ n: s.n, layout: s.layout, slots: withoutCredits(s.slots), figureImageId: s.figureImageId, take: s.take, claims: s.claims.map(({ text, kind, passageIds }) => ({ text, kind, passageIds })) })), null, 1);

export async function reviseSlides(provider: ModelProvider, ctx: ScriptCtx, slides: Slide[], instruction: string, target: number[] | "all"): Promise<Slide[]> {
  const scope = target === "all" ? "You may change any slide, add, cut, reorder or split slides." : `Change only slide${target.length === 1 ? "" : "s"} ${target.join(", ")}; each may become 1 or 2 slides. Return every other slide exactly as it is, with its n.`;
  const user = [`Sources:\n\n${ctx.sourceText}`, "", `Current slides:\n${forModel(slides)}`, "", `Change: ${instruction}`, scope, "Give every existing slide its current n; leave n out for a new slide."].join("\n");
  try {
    const revised = await callTool(provider, {
      system: scriptSystem(ctx, "You revise Yujian's LinkedIn carousel script in English, from the sources you're given, as he asks."),
      user,
      tool: REVISE,
      maxTokens: 8000,
      failure: "The revision was refused",
      parse: parseWith(ctx, (raw, next) => (target === "all" ? { ok: true, value: carryKept(slides, raw.map((r) => r.n), next) } : guardTargets(slides, target, raw, carryKept(slides, raw.map((r) => r.n), next)))),
    });
    return checkSlides(withCredits(revised, ctx.sources), ctx.passages).map((s, i) => ({ ...s, n: i + 1 }));
  } catch (err) {
    if (err instanceof ToolFailedError) throw new RevisionRefusedError(err.message, slides);
    throw err;
  }
}
