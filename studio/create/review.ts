import { readFileSync } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { ModelProvider, Part } from "../../server/providers/types";
import type { BrandKit, Rule } from "../style/store";
import type { Slide } from "../types";
import type { FitReport } from "./render";
import { callTool, rulesText, zodProblem } from "./tool";

export type Problem = { n: number; issue: string };

// Only reported: no revision can upload a logo.
export const NO_LOGO = "No logo uploaded";
export const CHECK_SOURCE = "Changed in review; check the source";
const REVIEW_WIDTH = 540;

const fitIssues = (fit: FitReport): string[] => [
  ...(fit.overflow.length ? [`Text doesn't fit: ${fit.overflow.join(", ")}`] : []),
  ...(fit.figureTooSmall ? ["Figure too small to read"] : []),
];

// What the templates' own measuring and the brand kit show, without a model.
export function deterministicIssues(slides: Slide[], pngs: { n: number; fit: FitReport }[], kit: BrandKit): Problem[] {
  const out: Problem[] = [];
  if (kit.placement.logo !== "none" && kit.logoAssetId == null && pngs.some((p) => p.n === 1) && slides.some((s) => s.n === 1)) out.push({ n: 1, issue: NO_LOGO });
  for (const p of pngs) out.push(...fitIssues(p.fit).map((issue) => ({ n: p.n, issue })));
  return out;
}

const TOOL = {
  name: "review_slides",
  description: "List the problems you see in the rendered slides. An empty list means every slide is fine.",
  parameters: {
    type: "object",
    properties: {
      problems: {
        type: "array",
        items: { type: "object", properties: { n: { type: "number", description: "The slide number." }, issue: { type: "string", description: "One problem, in a short sentence." } }, required: ["n", "issue"] },
      },
    },
    required: ["problems"],
  },
};
const Args = z.object({ problems: z.array(z.object({ n: z.number().int(), issue: z.string().trim().min(1) })) });

const SYSTEM = [
  "You check the rendered slides of Yujian's LinkedIn carousel before he sees them.",
  "Compare each slide image with its script and with Yujian's style rules and brand colors.",
  "List only problems a reader would notice: text cut off, crowded or hard to read, overlapping parts, colors outside the brand, a figure too small to read, text that differs from the script, or a broken style rule.",
  "Don't list a slide that is fine, and don't suggest taste changes.",
].join("\n");

const downscaled = async (path: string): Promise<Part> => ({
  type: "image",
  mediaType: "image/png",
  base64: (await sharp(readFileSync(path)).resize({ width: REVIEW_WIDTH, withoutEnlargement: true }).png().toBuffer()).toString("base64"),
});

// Deterministic problems first (they always count), then what a vision model sees.
export async function reviewSlides(provider: ModelProvider, slides: Slide[], pngs: { n: number; path: string; fit: FitReport }[], rules: Rule[], kit: BrandKit): Promise<Problem[]> {
  const fixed = deterministicIssues(slides, pngs, kit);

  const known = new Set(pngs.map((p) => p.n));
  const script = slides.filter((s) => known.has(s.n)).map((s) => ({ n: s.n, layout: s.layout, slots: s.slots, take: s.take }));
  const user = [
    "Yujian's style rules:",
    rulesText(rules),
    "",
    `Brand colors: ${Object.entries(kit.colors).map(([role, hex]) => `${role} ${hex}`).join(", ")}`,
    "",
    `Script:\n${JSON.stringify(script, null, 1)}`,
    "",
    "The rendered slides follow, each after its number.",
  ].join("\n");
  const parts: Part[] = [];
  for (const p of [...pngs].sort((a, b) => a.n - b.n)) parts.push({ type: "text", text: `Slide ${p.n}:` }, await downscaled(p.path));
  const seen = await callTool(provider, {
    system: SYSTEM,
    user,
    parts,
    tool: TOOL,
    maxTokens: 2000,
    failure: "Couldn't get a usable slide review from the model",
    parse: (args) => {
      const r = Args.safeParse(args);
      return r.success ? { ok: true, value: r.data.problems.filter((p) => known.has(p.n)) } : { ok: false, error: zodProblem(r.error) };
    },
  });
  return [...fixed, ...seen];
}
