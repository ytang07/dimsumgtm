import { z } from "zod";
import type { ModelProvider } from "../../server/providers/types";
import type { Claim, Infographic, Passage, Slide } from "../types";
import { creditsLine, type ScriptCtx } from "./script";
import { callTool, rulesText, zodProblem, type Parsed } from "./tool";
import { traceClaims } from "./trace";

const text = z.string().trim().min(1);
const ClaimArg = z.object({ text, kind: z.enum(["fact", "comparison", "quote"]), passageIds: z.array(z.number().int()) });
const Args = z.object({
  title: text,
  subtitle: z.string().trim().nullish(),
  // Yujian's rule: 3 points in one column, or 4 in a 2×2 grid. Two is never enough.
  points: z.array(z.object({ label: text, text, claims: z.array(ClaimArg).default([]) })).min(3).max(4),
  stat: z.object({ value: text, label: text, claims: z.array(ClaimArg).default([]) }).nullish(),
  take: z.string().trim().nullish(),
});

const claimSchema = {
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
};

const TOOL = {
  name: "write_infographic",
  description: "Write the one-page infographic.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      subtitle: { type: "string" },
      points: {
        type: "array",
        minItems: 3,
        maxItems: 4,
        items: { type: "object", properties: { label: { type: "string", description: "Two or three words." }, text: { type: "string" }, claims: claimSchema }, required: ["label", "text", "claims"] },
      },
      stat: { type: "object", properties: { value: { type: "string" }, label: { type: "string" }, claims: claimSchema }, required: ["value", "label", "claims"] },
      take: { type: "string", description: "Yujian's opinion: what it all means. Never traced." },
    },
    required: ["title", "points"],
  },
};

const SYSTEM = (ctx: ScriptCtx) =>
  [
    "You condense an approved LinkedIn carousel into a one-page infographic for Yujian, in English.",
    "The whole page must read at a glance in the feed: at most 120 words in total.",
    "Points: exactly 3 (shown in one column) or exactly 4 (shown as a 2×2 grid). Two is never enough. Each point is a short label and one or two sentences.",
    "An optional stat: one number that matters, with a short label.",
    "An optional take: Yujian's own view of what it all means. Write one when the points leave room for it; keep facts out of it.",
    "Claims: every factual statement lists the passage ids it rests on. Use only passages the carousel already cites. Every number must appear in a passage its claims cite.",
    "Yujian's style rules:",
    rulesText(ctx.rules),
  ].join("\n");

const slidesText = (slides: Slide[]) =>
  JSON.stringify(slides.map((s) => ({ n: s.n, layout: s.layout, slots: s.slots, take: s.take, claims: s.claims.map((c) => ({ text: c.text, passageIds: c.passageIds })) })), null, 1);

const toClaims = (raw: z.infer<typeof ClaimArg>[]): Claim[] => raw.map((c) => ({ ...c, status: "traced", reason: null, keptAt: null }));

function parse(cited: Set<number>) {
  return (args: unknown): Parsed<Infographic> => {
    const r = Args.safeParse(args);
    if (!r.success) return { ok: false, error: zodProblem(r.error) };
    const a = r.data;
    const all = [...a.points.flatMap((p) => p.claims), ...(a.stat?.claims ?? [])];
    const stray = [...new Set(all.flatMap((c) => c.passageIds).filter((id) => !cited.has(id)))];
    if (stray.length) return { ok: false, error: `claims cite passages the carousel doesn't: ${stray.map((id) => `P${id}`).join(", ")}` };
    return {
      ok: true,
      value: {
        title: a.title,
        subtitle: a.subtitle || null,
        points: a.points.map((p) => ({ label: p.label, text: p.text, claims: toClaims(p.claims) })),
        stat: a.stat ? { value: a.stat.value, label: a.stat.label, claims: toClaims(a.stat.claims) } : null,
        take: a.take || null,
        credits: null,
        issues: [],
      },
    };
  };
}

// Points and the stat are factual: each is traced like a slide.
export function checkInfographic(info: Infographic, passages: Map<number, Passage>): Infographic {
  return {
    ...info,
    points: info.points.map((p) => ({ ...p, claims: traceClaims(p.claims, `${p.label}\n${p.text}`, passages, p.label) })),
    stat: info.stat ? { ...info.stat, claims: traceClaims(info.stat.claims, `${info.stat.value}\n${info.stat.label}`, passages, info.stat.label) } : null,
  };
}

async function write(provider: ModelProvider, ctx: ScriptCtx, slides: Slide[], user: string): Promise<Infographic> {
  const cited = new Set(slides.flatMap((s) => s.claims.flatMap((c) => c.passageIds)));
  const info = await callTool(provider, {
    system: SYSTEM(ctx),
    user,
    tool: TOOL,
    maxTokens: 3000,
    failure: "Couldn't get a usable infographic from the model",
    parse: parse(cited),
  });
  return checkInfographic({ ...info, credits: creditsLine(ctx.sources) }, ctx.passages);
}

export function deriveInfographic(provider: ModelProvider, ctx: ScriptCtx, slides: Slide[], note: string | null): Promise<Infographic> {
  const user = [`Sources:\n\n${ctx.sourceText}`, "", `The approved carousel:\n${slidesText(slides)}`, ...(note ? ["", `Yujian's note for the infographic and diagrams: ${note}`] : [])].join("\n");
  return write(provider, ctx, slides, user);
}

// Rewrites the infographic to fix `instruction` (a comment, or problems found in its render). Kept claims stay kept when their text is unchanged.
export async function reviseInfographic(provider: ModelProvider, ctx: ScriptCtx, slides: Slide[], info: Infographic, instruction: string): Promise<Infographic> {
  const current = { title: info.title, subtitle: info.subtitle, points: info.points, stat: info.stat, take: info.take };
  const user = [
    `Sources:\n\n${ctx.sourceText}`,
    "",
    `The approved carousel:\n${slidesText(slides)}`,
    "",
    `The current infographic:\n${JSON.stringify(current, null, 1)}`,
    "",
    `Change it to address this, and keep everything else as it is:\n${instruction}`,
  ].join("\n");
  const next = await write(provider, ctx, slides, user);
  const kept = new Map([...info.points.flatMap((p) => p.claims), ...(info.stat?.claims ?? [])].filter((c) => c.status === "kept").map((c) => [c.text, c]));
  const carry = (cs: Claim[]) => cs.map((c) => kept.get(c.text) ?? c);
  return { ...next, points: next.points.map((p) => ({ ...p, claims: carry(p.claims) })), stat: next.stat ? { ...next.stat, claims: carry(next.stat.claims) } : null };
}
