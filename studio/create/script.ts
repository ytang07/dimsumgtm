import { z } from "zod";
import type { ModelProvider } from "../../server/providers/types";
import type { Rule, StudioSettings } from "../style/store";
import { LAYOUTS } from "../templates/layouts";
import type { Angle, Claim, LayoutId, Passage, Slide, Source } from "../types";
import { callTool, rulesText } from "./tool";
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

const Args = z.object({
  slides: z
    .array(
      z.object({
        layout: z.string(),
        slots: z.record(z.string(), z.unknown()),
        figureImageId: z.number().int().nullish(),
        take: z.string().nullish(),
        claims: z.array(z.object({ text: z.string().trim().min(1), kind: z.enum(["fact", "comparison", "quote"]), passageIds: z.array(z.number()) })).default([]),
      }),
    )
    .min(2),
});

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

const TOOL = {
  name: "write_script",
  description: "Write the carousel slide by slide.",
  parameters: {
    type: "object",
    properties: {
      slides: {
        type: "array",
        items: {
          type: "object",
          properties: {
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
        },
      },
    },
    required: ["slides"],
  },
};

const short = (authors: string[]) => (authors.length > 3 ? `${authors.slice(0, 3).join(", ")} et al.` : authors.join(", "));

export function withCredits(slides: Slide[], sources: Source[]): Slide[] {
  const credited = sources.filter((s) => !s.mine).map((s) => (s.authors.length ? `${s.title} — ${short(s.authors)}` : s.title));
  return slides.map((s) => {
    if (s.layout !== "closing") return s;
    const { credits: _old, ...slots } = s.slots;
    return { ...s, slots: credited.length ? { ...slots, credits: `Sources: ${credited.join("; ")}` } : slots };
  });
}

function toSlides(raw: z.infer<typeof Args>["slides"], ctx: ScriptCtx): { ok: true; value: Slide[] } | { ok: false; error: string } {
  const errors: string[] = [];
  const slides = raw.map((r, i): Slide => {
    const at = `slide ${i + 1}`;
    const layout = LAYOUTS[r.layout as LayoutId];
    let slots: Record<string, unknown> = r.slots;
    if (!layout) errors.push(`${at}: unknown layout "${r.layout}" (use one of ${ids.join(", ")})`);
    else {
      const parsed = layout.slots.safeParse(r.slots);
      if (parsed.success) slots = parsed.data as Record<string, unknown>;
      else errors.push(`${at}: invalid slots for ${r.layout}: ${parsed.error.issues.map((x) => `${x.path.join(".") || "slots"} ${x.message}`).join("; ")}`);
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

export async function writeScript(provider: ModelProvider, ctx: ScriptCtx, angle: Angle): Promise<Slide[]> {
  const { min, max } = ctx.settings.slideCount;
  const system = [
    "You write a LinkedIn carousel script in English for Yujian, slide by slide, from the sources you're given.",
    "Each slide picks a layout and fills its slots with plain text. Never write markup or CSS.",
    `Keep each slide within ${ctx.settings.maxWordsPerSlide} words. Use ${min}-${max} slides; the first is a cover and the last is a closing slide.`,
    "Layouts and their slots:",
    layoutList,
    "Claims: every factual statement on a slide (a result, a number, a quote, \"paper X found Y\") is listed as a claim with the passage ids it rests on, written as numbers from the [P<id>] markers in the sources.",
    "Every number on a slide must appear in a passage its claims cite. A comparison cites a passage for each side. A quote is copied word for word from its passage.",
    "A figure is an image id from the [I<id>] markers.",
    "Takes: `take` is Yujian's own opinion (a hook, framing or the \"so what\"), shown as his opinion and never traced. It is optional. Only write one when the angle calls for it, and don't invent one to fill a slot. Keep facts out of takes.",
    "Yujian's style rules:",
    rulesText(ctx.rules),
  ].join("\n");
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
    system,
    user,
    tool: TOOL,
    maxTokens: 8000,
    failure: "Couldn't get a usable script from the model",
    parse: (args) => {
      const r = Args.safeParse(args);
      return r.success ? toSlides(r.data.slides, ctx) : { ok: false, error: r.error.message };
    },
  });
  return checkSlides(withCredits(slides, ctx.sources), ctx.passages);
}
