import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { deriveDiagrams, reviseDiagram } from "../../studio/create/diagrams";
import type { ScriptCtx } from "../../studio/create/script";
import { DEFAULT_SETTINGS } from "../../studio/style/store";
import type { Passage, Slide, SourceImage } from "../../studio/types";
import { call, scriptedProvider } from "../helpers/scripted-provider";

const P = (id: number, text: string): Passage => ({ id, sourceId: 1, n: id, section: null, text });
const passages = [P(11, "ReAct interleaves reasoning traces and actions: the model writes a thought, takes an action, and reads the observation."), P(12, "Chain-of-thought reasons without acting, so errors in its facts go unchecked.")];
const ctx: ScriptCtx = {
  sourceText: passages.map((p) => `[P${p.id}] ${p.text}`).join("\n"), rules: [], settings: DEFAULT_SETTINGS, sources: [], note: undefined,
  passageIds: new Set([11, 12]), imageIds: new Set([3, 4]), passages: new Map(passages.map((p) => [p.id, p])),
};
const slides: Slide[] = [{ n: 1, layout: "point", slots: { heading: "Loop", body: "Thought, action, observation." }, figureImageId: null, take: null, claims: [{ text: "ReAct loops", kind: "fact", passageIds: [11], status: "traced", reason: null, keptAt: null }], issues: [], changedInReview: false }];
let images: SourceImage[];
beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), "fig-"));
  const path = join(dir, "fig1.png");
  await sharp({ create: { width: 1600, height: 900, channels: 3, background: "white" } }).png().toFile(path);
  images = [
    { id: 3, sourceId: 1, n: 1, path, width: 1600, height: 900, caption: "Figure 1: ReAct loop of Thought, Action and Observation.", description: "A loop: Thought leads to Action, Action to Observation, back to Thought.", slideWorthy: true },
    { id: 4, sourceId: 1, n: 2, path, width: 1600, height: 900, caption: "Table 2: results", description: "A results table.", slideWorthy: false },
  ];
});

const loop = (extra: Record<string, unknown> = {}) => ({
  title: "The ReAct loop",
  nodes: [
    { id: "t", label: "Thought", kind: "model", passageIds: [11] },
    { id: "a", label: "Action", kind: "tool", passageIds: [11] },
    { id: "o", label: "Observation", kind: "input", passageIds: [11] },
  ],
  edges: [{ from: "t", to: "a" }, { from: "a", to: "o" }, { from: "o", to: "t", label: "next turn" }],
  groups: [],
  steps: [
    { nodeIds: ["t"], edgeIds: [], caption: "The model writes a thought about what to do next.", passageIds: [11] },
    { nodeIds: ["a", "o"], edgeIds: [0, 1, 2], caption: "It acts, reads the observation, and thinks again.", passageIds: [11] },
  ],
  hook: "Models that only think make facts up.",
  answer: "ReAct interleaves reasoning traces and actions, so each step is grounded.",
  answerPassageIds: [11],
  ...extra,
});
const plan = (items: unknown[]) => call("plan_diagrams", { diagrams: items });

describe("deriveDiagrams", () => {
  it("plans a redraw and an invented flow; the redraw sees the figure", async () => {
    const flow = loop({ title: "CoT vs ReAct", nodes: [{ id: "c", label: "Chain-of-thought", kind: "model", passageIds: [12] }, { id: "r", label: "ReAct", kind: "model", passageIds: [11] }], edges: [{ from: "c", to: "r" }], steps: [{ nodeIds: ["c"], edgeIds: [], caption: "Chain-of-thought reasons without acting.", passageIds: [12] }, { nodeIds: ["r"], edgeIds: [0], caption: "ReAct checks facts by acting.", passageIds: [11] }] });
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: 3, focus: "the loop" }, { title: "CoT vs ReAct", sourceImageId: null, focus: "the difference" }])], [call("write_diagram", loop())], [call("write_diagram", flow)]]);
    const ds = await deriveDiagrams(provider, ctx, slides, images, "Focus the diagram on the loop.", true);
    expect(ds.map((d) => [d.n, d.title, d.sourceImageId])).toEqual([[1, "The ReAct loop", 3], [2, "CoT vs ReAct", null]]);
    expect(ds[0].issues).toEqual([]);
    expect(ds[0].steps[0].claim).toMatchObject({ text: "The model writes a thought about what to do next.", status: "traced", passageIds: [11] });
    expect(ds[0].nodes[0]).toMatchObject({ id: "t", label: "Thought", kind: "model", group: null });
    expect(ds[0].edges[2]).toEqual({ from: "o", to: "t", label: "next turn" });
    const redraw = (provider.requests[1].messages[0] as any).content;
    expect(redraw.some((p: any) => p.type === "image")).toBe(true);
    expect((provider.requests[2].messages[0] as any).content.some((p: any) => p.type === "image")).toBe(false);
    expect(JSON.stringify(provider.requests[0])).toContain("Focus the diagram on the loop.");
  });

  it("retries a diagram whose arrow points at a missing box", async () => {
    const bad = loop({ edges: [{ from: "t", to: "zzz" }] });
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: 3, focus: "loop" }])], [call("write_diagram", bad)], [call("write_diagram", loop())]]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(d.edges).toHaveLength(3);
    expect(JSON.stringify(provider.requests[2])).toContain("zzz");
  });

  it("flags a redrawn box that isn't in the figure or the text", async () => {
    const extra = loop({ nodes: [...loop().nodes, { id: "p", label: "Planner module", kind: "process", passageIds: [] }], steps: [...loop().steps, { nodeIds: ["p"], edgeIds: [], caption: "A planner decides.", passageIds: [11] }] });
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: 3, focus: "loop" }])], [call("write_diagram", extra)]]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(d.issues).toEqual(["Not in the figure or text: Planner module"]);
  });

  it("draws from the description alone when the model can't see images, and says so", async () => {
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: 3, focus: "loop" }])], [call("write_diagram", loop())]]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, false);
    expect((provider.requests[1].messages[0] as any).content.some((p: any) => p.type === "image")).toBe(false);
    expect(d.issues).toEqual(["Drawn from the figure's description; this model can't see images"]);
  });

  it("refuses a box that isn't in any step", async () => {
    const lonely = loop({ nodes: [...loop().nodes, { id: "x", label: "Action", kind: "tool", passageIds: [11] }] });
    const provider = scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f" }])], [call("write_diagram", lonely)], [call("write_diagram", loop())]]);
    await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(JSON.stringify(provider.requests[2])).toContain(`box \\"x\\" isn't in any step`);
  });

  it("refuses too many boxes", async () => {
    const many = loop({ nodes: Array.from({ length: 13 }, (_, i) => ({ id: `n${i}`, label: "Thought", kind: "process", passageIds: [11] })) });
    const lonely = loop({ nodes: [...loop().nodes, { id: "x", label: "Action", kind: "tool", passageIds: [11] }] });
    const provider = scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f" }])], [call("write_diagram", many)], [call("write_diagram", lonely)]]);
    await expect(deriveDiagrams(provider, ctx, slides, images, null, true)).rejects.toThrow(/Couldn't get a usable diagram/);
    // The retry quotes what was wrong with the first answer.
    expect(JSON.stringify(provider.requests[2])).toMatch(/nodes.*12|12.*nodes/);
  });
});

describe("posts: hooks, answers and placement", () => {
  it("stores each diagram's hook and traced answer, and places the strongest one after a carousel slide", async () => {
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: null, focus: "f", afterSlide: 1 }, { title: "Second", sourceImageId: null, focus: "g", afterSlide: 1 }])], [call("write_diagram", loop())], [call("write_diagram", loop({ answer: "It scored 99% everywhere.", answerPassageIds: [11] }))]]);
    const [a, b] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(a).toMatchObject({ hook: "Models that only think make facts up.", answer: "ReAct interleaves reasoning traces and actions, so each step is grounded.", placeAfter: 1 });
    expect(a.answerClaim).toMatchObject({ status: "traced", passageIds: [11] });
    expect(b.placeAfter).toBeNull();
    expect(b.answerClaim).toMatchObject({ status: "flagged", reason: "Number not in source: 99%" });
    expect(provider.requests[1].system).toContain("why it matters");
  });

  it("drops a placement that isn't a carousel slide", async () => {
    const provider = scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f", afterSlide: 42 }])], [call("write_diagram", loop())]]);
    expect((await deriveDiagrams(provider, ctx, slides, images, null, true))[0].placeAfter).toBeNull();
  });

  it("plans up to five diagrams", async () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ title: `D${i}`, sourceImageId: null, focus: "f" }));
    const provider = scriptedProvider([[plan(five)], [call("write_diagram", loop())]]);
    expect(await deriveDiagrams(provider, ctx, slides, images, null, true)).toHaveLength(5);
  });

  it("asks again for a hook that runs too long", async () => {
    const provider = scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f" }])], [call("write_diagram", loop({ hook: "word ".repeat(30) }))], [call("write_diagram", loop())]]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(d.hook).toBe("Models that only think make facts up.");
    expect(JSON.stringify(provider.requests[2])).toContain("hook");
  });
});

describe("narration", () => {
  const narrated = (extra: Record<string, unknown> = {}) =>
    loop({
      intro: "Most models answer from memory. What if they could check?",
      steps: [
        { ...loop().steps[0], narration: "First the model writes down what it thinks it should do next." },
        { ...loop().steps[1], narration: "Then it acts, reads what comes back, and thinks again with that in hand." },
      ],
      outro: "That loop is why ReAct makes fewer things up.",
      ...extra,
    });

  it("writes a line for every step, then checks and revises it with StoryScope", async () => {
    const provider = scriptedProvider([
      [plan([{ title: "The ReAct loop", sourceImageId: null, focus: "f" }])],
      [call("write_diagram", narrated())],
      [call("review_narration", { intro: "Ask a model a fact and it guesses. What if it could look?", steps: ["", "Then it acts, reads what comes back, and thinks again."], outro: "", notes: ["The intro now poses the question before the reveal."] })],
    ]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(d.narration).toEqual({
      intro: "Ask a model a fact and it guesses. What if it could look?",
      steps: ["First the model writes down what it thinks it should do next.", "Then it acts, reads what comes back, and thinks again."],
      outro: "That loop is why ReAct makes fewer things up.",
      edited: [false, false, false, false],
      notes: ["The intro now poses the question before the reveal."],
    });
    const review = provider.requests[2];
    expect(review.system).toMatch(/causal chain/i);
    expect(review.system).toMatch(/StoryScope/);
    expect(review.system).toMatch(/the idea, not the drawing/i);
    expect(provider.requests[1].system).toMatch(/Narrate the idea, not the drawing/);
    expect(JSON.stringify(review.messages)).toContain("First the model writes down");
  });

  it("refuses a step line that runs too long", async () => {
    const long = narrated({ steps: [{ ...loop().steps[0], narration: "word ".repeat(60) }, { ...loop().steps[1], narration: "ok" }] });
    const provider = scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f" }])], [call("write_diagram", long)], [call("write_diagram", narrated())], [call("review_narration", {})]]);
    const [d] = await deriveDiagrams(provider, ctx, slides, images, null, true);
    expect(d.narration.steps[0]).toBe("First the model writes down what it thinks it should do next.");
  });
});

describe("revisions and narration", () => {
  const base = async () => {
    const d = (await deriveDiagrams(scriptedProvider([[plan([{ title: "L", sourceImageId: null, focus: "f" }])], [call("write_diagram", loop({ intro: "Why?", outro: "So.", steps: loop().steps.map((st, i) => ({ ...st, narration: `Line ${i + 1}.` })) }))], [call("review_narration", {})]]), ctx, slides, images, null, true))[0];
    return { ...d, voice: { voiceId: "v", modelId: "m", segments: [{ text: "Why?", file: "/secret/path/a.mp3", seconds: 1 }] }, narration: { ...d.narration, notes: ["a note"] } };
  };
  const reworded = (extra: Record<string, unknown> = {}) => loop({ intro: "Why, really?", outro: "So, then.", steps: loop().steps.map((st, i) => ({ ...st, narration: `Reworded ${i + 1}.` })), ...extra });

  it("a fix round keeps the reviewed lines of steps that didn't change", async () => {
    const d = await base();
    const fixed = await reviseDiagram(scriptedProvider([[call("write_diagram", reworded())]]), ctx, d, images, ["Labels are cramped."], true, { keepLines: true });
    expect([fixed.narration.intro, ...fixed.narration.steps, fixed.narration.outro]).toEqual(["Why?", "Line 1.", "Line 2.", "So."]);
  });

  it("a redo takes the new lines, but never Yujian's own, even when the steps change", async () => {
    const d = await base();
    const mine = { ...d, narration: { ...d.narration, outro: "My own close.", steps: ["Line 1.", "My own step 2."], edited: [false, false, true, true] } };
    const three = reworded({ steps: [...loop().steps.map((st, i) => ({ ...st, narration: `Reworded ${i + 1}.` })), { nodeIds: ["o"], edgeIds: [], caption: "Then it observes.", passageIds: [11], narration: "Reworded 3." }] });
    const provider = scriptedProvider([[call("write_diagram", three)], [call("review_narration", {})]]);
    const r = await reviseDiagram(provider, ctx, mine, images, ["Stronger close."], true);
    expect(r.narration.outro).toBe("My own close.");
    expect(r.narration.steps).toEqual(["Reworded 1.", "My own step 2.", "Reworded 3."]);
    expect(r.narration.edited).toEqual([false, false, true, false, true]);
    const sent = JSON.stringify(provider.requests[0]);
    expect(sent).not.toContain("/secret/path");
    expect(sent).not.toContain("a note");
  });
});

describe("style rules", () => {
  it("planning and writing diagrams both follow the style guide, including how animations tell their story", async () => {
    const rule = "Animations: show why the problem matters, ask one clear question, reveal evidence, then answer it before the next question.";
    const ruled = { ...ctx, rules: [{ id: 1, text: rule, status: "active" as const, replacedBy: null, projectId: null, checkin: null, createdAt: 0 }] };
    const provider = scriptedProvider([[plan([{ title: "The ReAct loop", sourceImageId: null, focus: "f" }])], [call("write_diagram", loop())]]);
    await deriveDiagrams(provider, ruled, slides, images, null, true);
    expect(provider.requests[0].system).toContain(rule);
    expect(provider.requests[1].system).toContain(rule);
  });
});

describe("reviseDiagram", () => {
  it("rewrites one diagram from problems and keeps its number and source", async () => {
    const provider = scriptedProvider([[call("write_diagram", loop({ title: "ReAct, simpler" }))]]);
    const before = (await deriveDiagrams(scriptedProvider([[plan([{ title: "L", sourceImageId: 3, focus: "f" }])], [call("write_diagram", loop())]]), ctx, slides, images, null, true))[0];
    const d = await reviseDiagram(provider, ctx, { ...before, n: 2 }, images, ["Diagram too dense"], true);
    expect(d).toMatchObject({ n: 2, title: "ReAct, simpler", sourceImageId: 3 });
    expect(JSON.stringify(provider.requests[0])).toContain("Diagram too dense");
  });
});
