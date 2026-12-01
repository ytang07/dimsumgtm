import { postFields } from "../helpers/diagram";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import sharp from "sharp";
import { beforeAll, expect } from "vitest";
import { loadConfig } from "../../server/config";
import { createModel } from "../../server/providers/registry";
import type { GenerateRequest, GenerateResult, ModelProvider, ToolCall } from "../../server/providers/types";
import { getSlides, saveDiagrams } from "../../studio/create/projects";
import type { FitReport, RenderFn, RenderInput } from "../../studio/create/render";
import { whenIdle, whenPreviewsIdle } from "../../studio/create/runner";
import type { StudioDeps } from "../../studio/library/add";
import { createSource, storeRead } from "../../studio/library/store";
import { studioRoutes } from "../../studio/routes";
import type { PresetId } from "../../studio/types";
import { call } from "../helpers/scripted-provider";
import { tempDb } from "../helpers/db";

// Shared by the studio pipeline tests: a scripted model, stub renders, and a project at check-in 2.
export const pad = (s: string) => `${s} ${"Background detail that pads this paragraph out to a full passage length. ".repeat(4)}`;
export const ANGLES = [
  { hook: "Evals cut errors", audience: "ML engineers", argument: "Loops beat one-offs.", slideCount: 7 },
  { hook: "12,000 runs later", audience: "Founders", argument: "Scale tells.", slideCount: 7 },
  { hook: "Stop guessing", audience: "PMs", argument: "Measure first.", slideCount: 7 },
];
export const passageIdsIn = (req: GenerateRequest) => [...new Set([...JSON.stringify(req.messages).matchAll(/\[P(\d+)\]/g)].map((m) => Number(m[1])))];
export const raw = (ids: number[]) => [
  { layout: "cover", slots: { hook: "Evals cut errors" }, claims: [] },
  { layout: "point", slots: { heading: "Fewer errors", body: "Errors fell 31% across 12,000 runs, a long sentence that will not fit." }, claims: [{ text: "Errors fell 31%", kind: "fact", passageIds: ids }] },
  { layout: "point", slots: { heading: "Loops", body: "We ran evals in a loop." }, claims: [{ text: "We ran evals in a loop", kind: "fact", passageIds: ids }] },
  { layout: "closing", slots: { cta: "Follow for more" }, claims: [] },
];
export const withN = (slides: ReturnType<typeof raw>) => slides.map((s, i) => ({ ...s, n: i + 1 }));
// The revision shortens slide `n`'s body and returns every other slide as it was.
export const revise = (n: number, body: string) => (req: GenerateRequest) =>
  [call("revise_slides", { slides: withN(raw(passageIdsIn(req))).map((s) => (s.n === n ? { ...s, slots: { ...s.slots, body } } : s)) })];

export type Reply = ToolCall[] | ((req: GenerateRequest) => ToolCall[]);
// Answers each forced tool from its own queue; the last answer repeats.
export function router(queues: Record<string, Reply[]>): ModelProvider & { requests: GenerateRequest[] } {
  const requests: GenerateRequest[] = [];
  const used: Record<string, number> = {};
  return {
    requests,
    async generate(req): Promise<GenerateResult> {
      requests.push(structuredClone(req));
      const name = req.forceTool!;
      const q = queues[name] ?? [[call(name, name === "review_slides" ? { problems: [] } : {})]];
      const i = (used[name] = (used[name] ?? -1) + 1);
      const r = q[Math.min(i, q.length - 1)];
      return { toolCalls: typeof r === "function" ? r(req) : r, usage: { inputTokens: 10, outputTokens: 2 }, stop: "tool_use" };
    },
  };
}

export let PNG: Buffer;
beforeAll(async () => {
  PNG = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#ffffff" } }).png().toBuffer();
});

export const NO_FIT: FitReport = { overflow: [], shrunk: [], figureTooSmall: false, contentShare: null };
export type FitFn = (input: RenderInput, n: number, finalCall: number) => Omit<FitReport, "contentShare"> & { contentShare?: number | null };

// Previews (scale 0.4) always succeed; final renders use `fit` and may throw `fail.message`.
export function stubRender(fit: FitFn = () => NO_FIT) {
  const calls: RenderInput[] = [];
  const fail = { message: "" };
  const render: RenderFn = async (input) => {
    const final = input.scale !== 0.4;
    if (final) calls.push(input);
    if (final && fail.message) throw new Error(fail.message);
    mkdirSync(input.outDir, { recursive: true });
    return input.slides.map((s) => {
      const path = join(input.outDir, `${input.preset}-${s.n}.png`);
      writeFileSync(path, PNG);
      return { n: s.n, path, fit: final ? { ...NO_FIT, ...fit(input, s.n, calls.length) } : NO_FIT };
    });
  };
  return { render, calls, fail };
}

export async function setup(queues: Record<string, Reply[]>, opts: { fit?: FitFn; presets?: PresetId[]; vision?: boolean; formats?: Record<string, boolean>; pauseAfterCarousel?: boolean } = {}) {
  const db = tempDb();
  // A fake ElevenLabs key in its own env file: tests never see the repo's real one.
  const home = mkdtempSync(join(tmpdir(), "ah-"));
  writeFileSync(join(home, ".env.local"), "ELEVENLABS_API_KEY=test-key\n");
  const config = loadConfig({ AGENT_HUB_HOME: home, AGENT_HUB_ENV_FILE: join(home, ".env.local") });
  const model = createModel(db, { name: "M", provider: "anthropic", model: "m", ...(opts.vision === false && { caps: { tools: true, vision: false, computerUse: false } }) });
  const provider = router({ propose_angles: [[call("propose_angles", { angles: ANGLES })]], write_script: [(req) => [call("write_script", { slides: raw(passageIdsIn(req)) })]], ...queues });
  const stub = stubRender(opts.fit);
  // The infographic and diagram steps are recorded, not run: their own tests cover them.
  const formats = { derives: [] as { n: number; note: string | null }[], produces: 0, fail: { derive: "", produce: "" }, decks: [] as { n: number; preset: string }[], placeAfter: 2 as number | null, plans: 0, voiced: [] as string[], videos: [] as { name: string; voiced: number[] }[] };
  const deps: StudioDeps = {
    db, config, providerFor: (): ModelProvider => provider, render: stub.render,
    derive: async (_d, project, note) => {
      formats.derives.push({ n: getSlides(db, project.id).length, note });
      if (formats.fail.derive) throw new Error(formats.fail.derive);
      const step = (caption: string) => ({ nodeIds: [], edgeIds: [], caption, claim: { ...postFields.answerClaim, text: caption } });
      saveDiagrams(db, project.id, [{ ...postFields, n: 1, title: "Loop", sourceImageId: null, nodes: [], edges: [], groups: [], steps: [step("One."), step("Two.")], placeAfter: formats.placeAfter, issues: [] }]);
    },
    // Videos are stand-in files; their inputs are recorded.
    renderDiagramVideo: async (input) => {
      formats.videos.push({ name: input.name ?? input.preset, voiced: input.diagrams.map((d) => d.voice?.segments.filter((x) => x.file).length ?? 0) });
      mkdirSync(input.outDir, { recursive: true });
      const out = (ext: string) => {
        const p = join(input.outDir, `${input.name ?? input.preset}.${ext}`);
        writeFileSync(p, ext);
        return p;
      };
      return { mp4: out("mp4"), gif: input.gif ? out("gif") : null, gifNote: null, mp3: input.mp3 && input.diagrams.some((d) => d.voice) ? out("mp3") : null, frames: 1 };
    },
    // The voice is recorded, never real.
    tts: async (text) => {
      formats.voiced.push(text);
      return { mp3: Buffer.from(`mp3:${text}`), seconds: 1 + text.length / 20 };
    },
    // Planning at the Script check-in is recorded too, saving the same stand-in diagram — unless the test scripted the planner's answers.
    planDiagrams: queues.plan_diagrams || queues.write_diagram ? undefined : async (_d, project) => {
      formats.plans++;
      const step = (caption: string) => ({ nodeIds: [], edgeIds: [], caption, claim: { ...postFields.answerClaim, text: caption } });
      saveDiagrams(db, project.id, [{ ...postFields, n: 1, title: "Loop", sourceImageId: null, nodes: [], edges: [], groups: [], steps: [step("One."), step("Two.")], placeAfter: formats.placeAfter, narration: { intro: "Why?", steps: ["One.", "Two."], outro: "So.", edited: [false, false, false, false], notes: [] }, issues: [] }]);
    },
    // Deck and still renders write small stand-in PNGs; decks are recorded.
    renderDiagramDeck: async (input) => {
      formats.decks.push({ n: input.diagram.n, preset: input.preset });
      mkdirSync(input.outDir, { recursive: true });
      return Array.from({ length: input.diagram.steps.length + 2 }, (_, i) => {
        const p = join(input.outDir, `${input.preset}-diagram-${input.diagram.n}-${i + 1}.png`);
        writeFileSync(p, PNG);
        return p;
      });
    },
    renderDiagramStills: async (input) => {
      mkdirSync(input.outDir, { recursive: true });
      return input.diagrams.map((d) => {
        const p = join(input.outDir, `${input.preset}-diagram-${d.n}.png`);
        writeFileSync(p, PNG);
        return p;
      });
    },
    produce: async () => {
      formats.produces++;
      if (formats.fail.produce) throw new Error(formats.fail.produce);
    },
  };
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, deps));
  const { source } = createSource(db, "arxiv", "https://arxiv.org/abs/2401.00001");
  storeRead(db, join(config.studioDir, "sources"), source.id, {
    kind: "arxiv", origin: source.origin, title: "Paper", authors: ["A"], publishedAt: null,
    paragraphs: [{ section: null, text: pad("Errors fell 31% across 12,000 runs.") }, { section: null, text: pad("We ran evals in a loop.") }], images: [],
  }, false);
  const id = (await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "Evals: a field guide!", sourceIds: [source.id], modelId: model.id, presets: opts.presets ?? ["carousel-4x5"], formats: opts.formats, pauseAfterCarousel: opts.pauseAfterCarousel } })).json().id;
  await whenIdle(id);
  await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
  await whenIdle(id);
  await whenPreviewsIdle(id);
  const get = async () => (await app.inject({ url: `/api/studio/projects/${id}` })).json();
  const post = (path: string, payload?: unknown) => app.inject({ method: "POST", url: `/api/studio/projects/${id}${path}`, payload: payload as any });
  const approve = async () => {
    expect((await post("/approve")).statusCode).toBe(200);
    await whenIdle(id);
  };
  return { db, config, deps, app, provider, model, stub, formats, source, id, get, post, approve };
}

export const finalRenders = (calls: RenderInput[]) => calls.map((c) => [c.preset, c.slides.map((s) => s.n)]);
export const reqsFor = (p: { requests: GenerateRequest[] }, tool: string) => p.requests.filter((r) => r.forceTool === tool);
export const textOf = (r: GenerateRequest) => JSON.stringify(r.messages);
