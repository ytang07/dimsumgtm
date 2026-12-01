import { readFileSync } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { ModelProvider, Part } from "../../server/providers/types";
import { NODE_KINDS, type Claim, type Diagram, type Slide, type SourceImage } from "../types";
import { checkLabels } from "./labels";
import type { ScriptCtx } from "./script";
import { callTool, rulesText, zodProblem, type Parsed } from "./tool";
import { traceClaims } from "./trace";

export const MAX_DIAGRAMS = 5;
export const MAX_NODES = 12;
export const STEPS = { min: 2, max: 8 };
const LIMITS = { label: 6, edgeLabel: 3, caption: 18, hook: 20, answer: 25, line: 40, bookend: 35 };
export const NO_FIGURE_VISION = "Drawn from the figure's description; this model can't see images";
const FIGURE_WIDTH = 1024;

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const words = (max: number) => z.string().trim().min(1).refine((s) => wordCount(s) <= max, `at most ${max} words`);

const PlanArgs = z.object({
  diagrams: z.array(z.object({ title: z.string().trim().min(1), sourceImageId: z.number().int().nullish(), focus: z.string().trim().min(1), afterSlide: z.number().int().nullish() })).min(1).max(MAX_DIAGRAMS),
});

const DiagramArgs = z.object({
  title: z.string().trim().min(1),
  nodes: z.array(z.object({ id: z.string().trim().min(1), label: words(LIMITS.label), kind: z.enum(NODE_KINDS as [string, ...string[]]), group: z.string().nullish(), passageIds: z.array(z.number().int()).default([]) })).min(2).max(MAX_NODES),
  edges: z.array(z.object({ from: z.string(), to: z.string(), label: words(LIMITS.edgeLabel).nullish() })).default([]),
  groups: z.array(z.object({ id: z.string().trim().min(1), label: z.string().trim().min(1) })).default([]),
  steps: z.array(z.object({ nodeIds: z.array(z.string()).default([]), edgeIds: z.array(z.number().int()).default([]), caption: words(LIMITS.caption), passageIds: z.array(z.number().int()).default([]), narration: z.union([words(LIMITS.line), z.literal("")]).default("") })).min(STEPS.min).max(STEPS.max),
  intro: z.union([words(LIMITS.bookend), z.literal("")]).default(""),
  outro: z.union([words(LIMITS.bookend), z.literal("")]).default(""),
  hook: words(LIMITS.hook),
  answer: words(LIMITS.answer),
  answerPassageIds: z.array(z.number().int()).default([]),
});

const PLAN_TOOL = {
  name: "plan_diagrams",
  description: "Choose the diagrams that explain how the material works.",
  parameters: {
    type: "object",
    properties: {
      diagrams: {
        type: "array",
        minItems: 1,
        maxItems: MAX_DIAGRAMS,
        items: {
          type: "object",
          properties: {
            title: { type: "string" },
            sourceImageId: { type: "number", description: "The figure I<id> to redraw, without the I. Leave out to build a flow from the text." },
            focus: { type: "string", description: "What this diagram explains, in one line." },
            afterSlide: { type: "number", description: "For the first (strongest) diagram only: the number of the carousel slide whose point it explains; its build-up goes right after it." },
          },
          required: ["title", "focus"],
        },
      },
    },
    required: ["diagrams"],
  },
};

const DIAGRAM_TOOL = {
  name: "write_diagram",
  description: "Write one diagram as boxes, arrows, optional groups, and the steps that build it up.",
  parameters: {
    type: "object",
    properties: {
      title: { type: "string" },
      nodes: {
        type: "array",
        maxItems: MAX_NODES,
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "Short and unique, like \"t\" or \"env\"." },
            label: { type: "string", description: `At most ${LIMITS.label} words.` },
            kind: { type: "string", enum: NODE_KINDS },
            group: { type: "string", description: "A group id, if the box sits in a group." },
            passageIds: { type: "array", items: { type: "number" }, description: "Passages P<id> that name or describe this box." },
          },
          required: ["id", "label", "kind", "passageIds"],
        },
      },
      edges: { type: "array", items: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, label: { type: "string", description: `At most ${LIMITS.edgeLabel} words.` } }, required: ["from", "to"] } },
      groups: { type: "array", items: { type: "object", properties: { id: { type: "string" }, label: { type: "string" } }, required: ["id", "label"] } },
      steps: {
        type: "array",
        minItems: STEPS.min,
        maxItems: STEPS.max,
        items: {
          type: "object",
          properties: {
            nodeIds: { type: "array", items: { type: "string" }, description: "Boxes that appear in this step." },
            edgeIds: { type: "array", items: { type: "number" }, description: "Indexes into edges of the arrows drawn in this step." },
            caption: { type: "string", description: `What happens in this step, at most ${LIMITS.caption} words.` },
            passageIds: { type: "array", items: { type: "number" }, description: "Passages P<id> the caption rests on." },
            narration: { type: "string", description: `What Yujian says over this step, in the first person, spoken English: at most ${LIMITS.line} words. It can say more than the caption.` },
          },
          required: ["nodeIds", "edgeIds", "caption", "passageIds", "narration"],
        },
      },
      hook: { type: "string", description: `Why it matters, for the cover of this diagram's own post: at most ${LIMITS.hook} words, in Yujian's voice.` },
      answer: { type: "string", description: `What the diagram shows, for the post's closing slide: at most ${LIMITS.answer} words.` },
      answerPassageIds: { type: "array", items: { type: "number" }, description: "Passages P<id> the answer rests on." },
      intro: { type: "string", description: `What Yujian says over the title card: why it matters, ending on the one question the diagram answers. At most ${LIMITS.bookend} words.` },
      outro: { type: "string", description: `What Yujian says over the finished diagram: the answer. At most ${LIMITS.bookend} words.` },
    },
    required: ["title", "nodes", "edges", "steps", "hook", "answer", "answerPassageIds", "intro", "outro"],
  },
};

const figureText = (img: SourceImage | undefined) => (img ? [img.caption, img.description].filter(Boolean).join("\n") : "");
const imageLine = (i: SourceImage) => `[I${i.id}]${i.slideWorthy ? "" : " (not slide-worthy)"} ${figureText(i) || "(no caption)"}`;
const slidesText = (slides: Slide[]) => JSON.stringify(slides.map((s) => ({ n: s.n, layout: s.layout, slots: s.slots, take: s.take })), null, 1);

async function figurePart(img: SourceImage): Promise<Part> {
  const png = await sharp(readFileSync(img.path)).resize({ width: FIGURE_WIDTH, withoutEnlargement: true }).png().toBuffer();
  return { type: "image", mediaType: "image/png", base64: png.toString("base64") };
}

// Every cross-reference must hold, or the model is asked again.
function parseDiagram(ctx: ScriptCtx) {
  return (args: unknown): Parsed<z.infer<typeof DiagramArgs>> => {
    const r = DiagramArgs.safeParse(args);
    if (!r.success) return { ok: false, error: zodProblem(r.error) };
    const d = r.data;
    const errors: string[] = [];
    const ids = new Set(d.nodes.map((n) => n.id));
    if (ids.size !== d.nodes.length) errors.push("box ids must be unique");
    const groups = new Set(d.groups.map((g) => g.id));
    for (const n of d.nodes) if (n.group && !groups.has(n.group)) errors.push(`box "${n.id}" is in a group "${n.group}" that isn't listed`);
    d.edges.forEach((e, i) => {
      if (!ids.has(e.from) || !ids.has(e.to)) errors.push(`arrow ${i} (${e.from} → ${e.to}) points at a box that doesn't exist`);
    });
    d.steps.forEach((s, i) => {
      for (const id of s.nodeIds) if (!ids.has(id)) errors.push(`step ${i + 1} names a box "${id}" that doesn't exist`);
      for (const e of s.edgeIds) if (e < 0 || e >= d.edges.length) errors.push(`step ${i + 1} names arrow ${e}, which doesn't exist`);
    });
    const shown = new Set(d.steps.flatMap((s) => s.nodeIds));
    for (const n of d.nodes) if (!shown.has(n.id)) errors.push(`box "${n.id}" isn't in any step`);
    const stray = [...new Set([...d.nodes.flatMap((n) => n.passageIds), ...d.steps.flatMap((s) => s.passageIds)].filter((id) => !ctx.passageIds.has(id)))];
    if (stray.length) errors.push(`unknown passages: ${stray.map((id) => `P${id}`).join(", ")}`);
    return errors.length ? { ok: false, error: errors.join("; ") } : { ok: true, value: d };
  };
}

const SYSTEM = (ctx: ScriptCtx) =>
  [
    "You draw architecture and flow diagrams for Yujian's short videos, in English. A diagram explains how something works: its parts, and how work or data flows between them.",
    "A diagram is boxes (nodes), arrows (edges), optional groups, and 2 to 8 steps. Each step adds boxes and arrows and has a caption; the video builds the diagram up step by step.",
    `At most ${MAX_NODES} boxes. Labels are at most ${LIMITS.label} words, arrow labels at most ${LIMITS.edgeLabel}, captions at most ${LIMITS.caption}. Every box appears in some step.`,
    "When redrawing a figure, use only the boxes and arrows the figure shows, with its own words for labels. Never add a box the figure or the text doesn't have.",
    "When building a flow from the text, every box and caption must come from the passages; list the passage ids each rests on.",
    "Each diagram is also narrated in Yujian's voice: an intro over the title card, a spoken line per step, and an outro over the finished diagram. Write them as he would say them aloud, in the first person, plainly; a line can explain more than its caption.",
    "Narrate the idea, not the drawing: the viewer sees the boxes appear, so never say what's being drawn (\"I add the observation\", \"here's the arrow\", \"I reveal\").",
    "Each diagram is also a post of its own, told in this order: the hook says why it matters, the first step poses one clear question, the steps reveal what the evidence shows, and the answer closes it before anything new is raised.",
    "Yujian's style rules:",
    rulesText(ctx.rules),
  ].join("\n");

async function writeOne(provider: ModelProvider, ctx: ScriptCtx, plan: { title: string; sourceImageId: number | null; focus: string }, images: SourceImage[], vision: boolean, extra: string[]): Promise<Diagram> {
  const img = plan.sourceImageId != null ? images.find((i) => i.id === plan.sourceImageId) : undefined;
  const user = [
    `Sources:\n\n${ctx.sourceText}`,
    "",
    `Diagram: ${plan.title}`,
    `It explains: ${plan.focus}`,
    img ? `Redraw figure I${img.id}. Its caption and description:\n${figureText(img) || "(none)"}${vision ? "\nThe figure itself is attached." : ""}` : "Build a flow from the text; there's no figure to redraw.",
    ...extra,
  ].join("\n");
  const d = await callTool(provider, {
    system: SYSTEM(ctx),
    user,
    parts: img && vision ? [await figurePart(img)] : [],
    tool: DIAGRAM_TOOL,
    maxTokens: 4000,
    failure: "Couldn't get a usable diagram from the model",
    parse: parseDiagram(ctx),
  });
  const diagram: Diagram = {
    n: 0,
    title: d.title,
    sourceImageId: img?.id ?? null,
    nodes: d.nodes.map((n) => ({ id: n.id, label: n.label, kind: n.kind as Diagram["nodes"][number]["kind"], group: n.group ?? null, passageIds: n.passageIds })),
    edges: d.edges.map((e) => ({ from: e.from, to: e.to, label: e.label ?? null })),
    groups: d.groups,
    steps: d.steps.map((s) => {
      const claim: Claim = { text: s.caption, kind: "fact", passageIds: s.passageIds, status: "traced", reason: null, keptAt: null };
      return { nodeIds: s.nodeIds, edgeIds: s.edgeIds, caption: s.caption, claim: traceClaims([claim], s.caption, ctx.passages, null)[0] };
    }),
    hook: d.hook,
    answer: d.answer,
    answerClaim: traceClaims([{ text: d.answer, kind: "fact", passageIds: d.answerPassageIds, status: "traced", reason: null, keptAt: null }], d.answer, ctx.passages, null)[0],
    placeAfter: null,
    narration: { intro: d.intro, steps: d.steps.map((st) => st.narration), outro: d.outro, edited: [false, ...d.steps.map(() => false), false], notes: [] },
    voice: null,
    issues: [],
  };
  const issues = checkLabels(diagram, { figureText: figureText(img), passages: ctx.passages });
  if (img && !vision) issues.push(NO_FIGURE_VISION);
  return { ...diagram, issues };
}

/**
 * Plans 1–3 diagrams from the approved carousel, favouring the sources' own structural figures, and writes each one.
 * A redraw sees the figure when the model has vision; otherwise it works from the figure's caption and description, and says so.
 */
export async function deriveDiagrams(provider: ModelProvider, ctx: ScriptCtx, slides: Slide[], images: SourceImage[], note: string | null, vision: boolean): Promise<Diagram[]> {
  const known = new Set(images.map((i) => i.id));
  const plans = await callTool(provider, {
    system: [
      `You pick the diagrams that explain how the material in Yujian's carousel works: 1 to ${MAX_DIAGRAMS}, one per distinct mechanism. Each becomes a post of its own and a short video; list the strongest first, and say which carousel slide it explains.`,
      "Prefer redrawing a source figure that shows a structure (an architecture, a pipeline, a loop). Build a flow from the text when no figure shows the mechanism.",
      "Never pick a chart or results table to redraw.",
      "Yujian's style rules (follow the ones about animations when choosing and ordering the diagrams):",
      rulesText(ctx.rules),
    ].join("\n"),
    user: [
      `Sources:\n\n${ctx.sourceText}`,
      "",
      `Figures:\n${images.map(imageLine).join("\n") || "(none)"}`,
      "",
      `The approved carousel:\n${slidesText(slides)}`,
      ...(note ? ["", `Yujian's note for the infographic and diagrams: ${note}`] : []),
    ].join("\n"),
    tool: PLAN_TOOL,
    maxTokens: 1500,
    failure: "Couldn't get a usable diagram plan from the model",
    parse: (args) => {
      const r = PlanArgs.safeParse(args);
      if (!r.success) return { ok: false, error: zodProblem(r.error) };
      const bad = r.data.diagrams.map((d) => d.sourceImageId).filter((id): id is number => id != null && !known.has(id));
      return bad.length ? { ok: false, error: `unknown figures: ${bad.map((id) => `I${id}`).join(", ")}` } : { ok: true, value: r.data.diagrams };
    },
  });
  const out: Diagram[] = [];
  for (const [i, plan] of plans.entries()) {
    const d = await reviewNarration(provider, ctx, await writeOne(provider, ctx, { ...plan, sourceImageId: plan.sourceImageId ?? null }, images, vision, note ? [`Yujian's note: ${note}`] : []));
    // The strongest diagram (listed first) is built up inside the main carousel, after the slide it explains.
    const after = i === 0 && plan.afterSlide != null && slides.some((sl) => sl.n === plan.afterSlide) ? plan.afterSlide : null;
    out.push({ ...d, n: i + 1, placeAfter: after });
  }
  return out;
}

// A step is "the same" when it shows the same caption, boxes and arrows.
const stepKey = (st: Diagram["steps"][number]) => JSON.stringify([st.caption, st.nodeIds, st.edgeIds]);

/**
 * Rewrites one diagram to fix `problems` (from its render and review, or Yujian's comment), keeping its number and its figure.
 * Narration: Yujian's own lines always stay (intro to intro, outro to outro, a step's line to the step with the same caption).
 * With `keepLines` (an automatic fix round), every reviewed line of a step that didn't change stays too, so nothing is voiced again
 * for nothing; otherwise (a redo from his comment) the new lines are taken and given the StoryScope pass.
 */
export async function reviseDiagram(provider: ModelProvider, ctx: ScriptCtx, d: Diagram, images: SourceImage[], problems: string[], vision: boolean, opts: { keepLines?: boolean } = {}): Promise<Diagram> {
  const { n: _n, issues: _issues, voice: _voice, ...rest } = d;
  // The model sees the diagram and its narration, not local file paths or the review's notes.
  const current = { ...rest, narration: { intro: d.narration.intro, steps: d.narration.steps, outro: d.narration.outro }, steps: rest.steps.map(({ claim, ...st }) => ({ ...st, passageIds: claim.passageIds })) };
  const next = await writeOne(provider, ctx, { title: d.title, sourceImageId: d.sourceImageId, focus: d.title }, images, vision, [
    "",
    `The current diagram:\n${JSON.stringify(current, null, 1)}`,
    "",
    `Change it to address these, and keep everything else as it is:\n${problems.map((p) => `- ${p}`).join("\n")}`,
  ]);
  // A caption Yujian kept stays kept while its words are unchanged.
  const kept = new Map(d.steps.filter((s) => s.claim.status === "kept").map((s) => [s.caption, s.claim]));
  const answerClaim = d.answerClaim.status === "kept" && d.answerClaim.text === next.answer ? d.answerClaim : next.answerClaim;

  const old = d.narration;
  const oldStep = new Map(d.steps.map((st, i) => [stepKey(st), i]));
  const byCaption = new Map(d.steps.map((st, i) => [st.caption, i]));
  const pick = (mine: boolean, keep: boolean, was: string, fresh: string) => (mine || keep ? was : fresh);
  const intro = pick(old.edited[0], !!opts.keepLines, old.intro, next.narration.intro);
  const outro = pick(old.edited.at(-1)!, !!opts.keepLines, old.outro, next.narration.outro);
  const stepLines = next.steps.map((st, i) => {
    const same = oldStep.get(stepKey(st));
    const sameCaption = byCaption.get(st.caption);
    if (sameCaption != null && old.edited[sameCaption + 1]) return { text: old.steps[sameCaption], mine: true };
    if (opts.keepLines && same != null) return { text: old.steps[same], mine: false };
    return { text: next.narration.steps[i], mine: false };
  });
  const revised: Diagram = {
    ...next,
    n: d.n,
    placeAfter: d.placeAfter,
    answerClaim,
    voice: d.voice,
    steps: next.steps.map((s) => (kept.has(s.caption) ? { ...s, claim: kept.get(s.caption)! } : s)),
    narration: {
      intro,
      steps: stepLines.map((x) => x.text),
      outro,
      edited: [old.edited[0], ...stepLines.map((x) => x.mine), old.edited.at(-1)!],
      notes: opts.keepLines ? old.notes : [],
    },
  };
  return opts.keepLines ? revised : reviewNarration(provider, ctx, revised);
}

const ReviewArgs = z.object({
  intro: z.string().trim().default(""),
  steps: z.array(z.string().trim()).default([]),
  outro: z.string().trim().default(""),
  notes: z.array(z.string().trim().min(1)).max(4).default([]),
});

const REVIEW_TOOL = {
  name: "review_narration",
  description: "Return the narration's revised lines (empty where a line should stay as it is) and up to 4 short notes on what you changed and why.",
  parameters: {
    type: "object",
    properties: {
      intro: { type: "string" },
      steps: { type: "array", items: { type: "string" }, description: "One entry per step, in order; empty to keep a line." },
      outro: { type: "string" },
      notes: { type: "array", items: { type: "string" }, maxItems: 4 },
    },
    required: ["intro", "steps", "outro", "notes"],
  },
};

// StoryScope (Russell et al., arXiv:2604.03136), adapted from fiction to a spoken explainer: an unvalidated extension, used as a revision checklist.
const STORYSCOPE = [
  "You check and revise the narration of one of Yujian's diagram videos using StoryScope's narrative features, adapted from fiction to a spoken explainer.",
  "First map it privately: the events (what each line says happens), the causal links between them, the question the intro opens, where the answer is revealed, how often Yujian addresses the viewer, and the point of view.",
  "Then judge these features and revise only where one is weak:",
  "- Continuity of the main causal chain: each line follows from the one before, so the narration explains how something works instead of listing facts.",
  "- Curiosity and revelation: the intro raises one clear question about why or how; the steps reveal the evidence; the outro answers it before anything new is raised (Yujian's story order: why it matters, one question, evidence, answer).",
  "- Recontextualisation: the answer makes the earlier steps read differently, rather than repeating them.",
  "- Thematic explicitness: the point lands through what the diagram shows; no closing moral or summary sermon.",
  "- Reader address: speak to the viewer sparingly (\"you\" in the question or the close), not in every line.",
  "- Perspective: first person, Yujian's voice; spoken, plain English that sounds natural aloud.",
  "- The idea, not the drawing: rewrite any line that narrates the diagram's mechanics (\"I add the observation\", \"I reveal the arrow\", \"here I'm highlighting\") into what the idea is.",
  "Keep every factual statement exactly as supported by the diagram's captions and the sources; never add a claim. Keep each step's line about that step.",
  `Lines stay within ${LIMITS.line} words (steps) and ${LIMITS.bookend} words (intro, outro). Leave a line empty to keep it. Never return text for a line marked as Yujian's own.`,
].join("\n");

/**
 * The StoryScope pass on a diagram's narration: revised lines replace the ones Yujian hasn't edited, and its notes are kept to show
 * beside the narration. A failed or empty review keeps the narration as written.
 */
export async function reviewNarration(provider: ModelProvider, ctx: ScriptCtx, d: Diagram): Promise<Diagram> {
  const n = d.narration;
  const lines = [n.intro, ...n.steps, n.outro];
  const show = (i: number, label: string, text: string) => `${label}${n.edited[i] ? " (Yujian's own: keep)" : ""}: ${text || "(empty)"}`;
  const user = [
    `Diagram: ${d.title}`,
    `Hook: ${d.hook}`,
    `Answer: ${d.answer}`,
    "",
    show(0, "Intro", n.intro),
    ...d.steps.map((st, i) => `${show(i + 1, `Step ${i + 1}`, n.steps[i] ?? "")}\n  (caption on screen: ${st.caption})`),
    show(lines.length - 1, "Outro", n.outro),
    "",
    `Sources, for checking facts:\n${ctx.sourceText}`,
  ].join("\n");
  let review: z.infer<typeof ReviewArgs>;
  try {
    review = await callTool(provider, {
      system: STORYSCOPE,
      user,
      tool: REVIEW_TOOL,
      maxTokens: 2500,
      failure: "Couldn't get a usable narration review",
      parse: (args) => {
        const r = ReviewArgs.safeParse(args ?? {});
        if (!r.success) return { ok: false, error: zodProblem(r.error) };
        if (r.data.steps.length && r.data.steps.length !== d.steps.length) return { ok: false, error: `steps must have ${d.steps.length} entries, one per step` };
        const tooLong = [r.data.intro, r.data.outro].some((t) => wordCount(t) > LIMITS.bookend) || r.data.steps.some((t) => wordCount(t) > LIMITS.line);
        return tooLong ? { ok: false, error: "a line is over its word limit" } : { ok: true, value: r.data };
      },
    });
  } catch {
    return d;
  }
  const next = [review.intro, ...d.steps.map((_, i) => review.steps[i] ?? ""), review.outro];
  const merged = lines.map((old, i) => (n.edited[i] || !next[i] ? old : next[i]));
  return { ...d, narration: { ...n, intro: merged[0], steps: merged.slice(1, -1), outro: merged.at(-1)!, notes: review.notes } };
}
