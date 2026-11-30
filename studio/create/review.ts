import { readFileSync } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { ModelProvider, Part } from "../../server/providers/types";
import type { BrandKit, Rule } from "../style/store";
import type { Infographic, PresetId, Slide } from "../types";
import type { FitReport } from "./render";
import { callTool, rulesText, zodProblem } from "./tool";

export type Problem = { n: number; issue: string };

// Only reported: no revision can upload a logo.
export const NO_LOGO = "No logo uploaded";
export const NO_HEADSHOT = "No headshot uploaded";
export const CHECK_SOURCE = "Changed in review; check the source";
// Yujian's rule: a comparison that fills less than 60% of the card gets a "My take" underneath.
export const TAKE_NEEDED = "Comparison leaves room: add My take";
export const TAKE_SHARE = 0.6;
// Only reported too: the slides still go to check-in 3 with their text-fit checks.
const SKIPPED = "Visual check skipped: ";
export const NO_VISION = `${SKIPPED}this model can't see images`;
export const reportOnly = (issue: string) => issue === NO_LOGO || issue === NO_HEADSHOT || issue.startsWith(SKIPPED);
const skipped = (err: unknown): string => {
  const why = ((err as Error)?.message || String(err)).split("\n")[0].trim();
  return SKIPPED + (why.length > 120 ? `${why.slice(0, 117)}…` : why || "the model gave no answer");
};
const REVIEW_WIDTH = 540;

const fitIssues = (fit: FitReport): string[] => [
  ...(fit.overflow.length ? [`Text doesn't fit: ${fit.overflow.join(", ")}`] : []),
  ...(fit.figureTooSmall ? ["Figure too small to read"] : []),
];

// What the templates' own measuring and the brand kit show, without a model.
export function deterministicIssues(slides: Slide[], pngs: { n: number; fit: FitReport }[], kit: BrandKit): Problem[] {
  const out: Problem[] = [];
  if (kit.placement.logo !== "none" && kit.logoAssetId == null && pngs.some((p) => p.n === 1) && slides.some((s) => s.n === 1)) out.push({ n: 1, issue: NO_LOGO });
  if (kit.headshotAssetId == null && pngs.some((p) => p.n === 1) && slides.some((s) => s.n === 1 && s.layout === "cover")) out.push({ n: 1, issue: NO_HEADSHOT });
  for (const p of pngs) out.push(...fitIssues(p.fit).map((issue) => ({ n: p.n, issue })));
  for (const p of pngs) {
    const slide = slides.find((s) => s.n === p.n);
    if (slide?.layout === "comparison" && !slide.take && p.fit.contentShare != null && p.fit.contentShare < TAKE_SHARE) out.push({ n: p.n, issue: TAKE_NEEDED });
  }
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

// Deterministic problems first (they always count), then what a vision model sees. Without vision, or when the model fails, the visual check is skipped and noted on slide 1.
export async function reviewSlides(provider: ModelProvider, slides: Slide[], pngs: { n: number; path: string; fit: FitReport }[], rules: Rule[], kit: BrandKit, vision = true): Promise<Problem[]> {
  const fixed = deterministicIssues(slides, pngs, kit);
  if (!vision) return [...fixed, { n: 1, issue: NO_VISION }];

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
  let seen: Problem[];
  try {
    seen = await callTool(provider, {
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
  } catch (err) {
    return [...fixed, { n: 1, issue: skipped(err) }];
  }
  return [...fixed, ...seen];
}

// The infographic: the same checks as a slide, per preset it was rendered at.
export const PAGE_TAKE_NEEDED = "Leaves room: add My take";

export function infographicIssues(info: Infographic, pages: { preset: PresetId; fit: FitReport }[], kit: BrandKit): string[] {
  const out = new Set<string>();
  if (kit.logoAssetId == null && kit.placement.logo !== "none") out.add(NO_LOGO);
  if (kit.headshotAssetId == null) out.add(NO_HEADSHOT);
  for (const p of pages) {
    for (const issue of fitIssues(p.fit)) out.add(issue);
    if (!info.take && p.fit.contentShare != null && p.fit.contentShare < TAKE_SHARE) out.add(PAGE_TAKE_NEEDED);
  }
  return [...out];
}

const PAGE_TOOL = {
  name: "review_infographic",
  description: "List the problems you see in the rendered infographic. An empty list means it's fine.",
  parameters: { type: "object", properties: { problems: { type: "array", items: { type: "string", description: "One problem, in a short sentence." } } }, required: ["problems"] },
};
const PageArgs = z.object({ problems: z.array(z.string().trim().min(1)).default([]) });

// Deterministic problems first, then what a vision model sees in every size's render. Without vision the visual check is skipped and noted.
export async function reviewInfographic(provider: ModelProvider, info: Infographic, pages: { preset: PresetId; path: string; fit: FitReport }[], rules: Rule[], kit: BrandKit, vision = true): Promise<string[]> {
  const fixed = infographicIssues(info, pages, kit);
  if (!vision) return [...fixed, NO_VISION];
  const parts: Part[] = [];
  for (const p of pages) parts.push({ type: "text", text: `Size ${p.preset}:` }, await downscaled(p.path));
  const { title, subtitle, points, stat, take } = info;
  try {
    const seen = await callTool(provider, {
      system: [
        "You check Yujian's one-page infographic before he sees it. The same page is rendered at each size shown.",
        "List only problems a reader would notice: text cut off, crowded or hard to read, overlapping parts, colors outside the brand, text that differs from the spec, or a broken style rule.",
      ].join("\n"),
      user: [`Yujian's style rules:\n${rulesText(rules)}`, "", `Brand colors: ${Object.entries(kit.colors).map(([r, hex]) => `${r} ${hex}`).join(", ")}`, "", `Spec:\n${JSON.stringify({ title, subtitle, points: points.map(({ label, text }) => ({ label, text })), stat: stat && { value: stat.value, label: stat.label }, take }, null, 1)}`].join("\n"),
      parts,
      tool: PAGE_TOOL,
      maxTokens: 1500,
      failure: "Couldn't get a usable infographic review from the model",
      parse: (args) => {
        const r = PageArgs.safeParse(args ?? {});
        return r.success ? { ok: true, value: r.data.problems } : { ok: false, error: zodProblem(r.error) };
      },
    });
    return [...fixed, ...seen.filter((x) => !fixed.includes(x))];
  } catch (err) {
    return [...fixed, skipped(err)];
  }
}
