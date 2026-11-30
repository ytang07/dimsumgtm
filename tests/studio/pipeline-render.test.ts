import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { unzipSync } from "fflate";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { createModel } from "../../server/providers/registry";
import type { GenerateRequest, GenerateResult, ModelProvider, ToolCall } from "../../server/providers/types";
import { createSource, getSource, storeRead } from "../../studio/library/store";
import { getProject, recoverStudio, setState } from "../../studio/create/projects";
import type { FitReport, RenderFn, RenderInput } from "../../studio/create/render";
import { reviewSlides } from "../../studio/create/review";
import { whenIdle, whenPreviewsIdle } from "../../studio/create/runner";
import { studioRoutes } from "../../studio/routes";
import { DEFAULT_KIT } from "../../studio/style/store";
import type { PresetId, Slide } from "../../studio/types";
import { call } from "../helpers/scripted-provider";
import { tempDb } from "../helpers/db";

const pad = (s: string) => `${s} ${"Background detail that pads this paragraph out to a full passage length. ".repeat(4)}`;
const ANGLES = [
  { hook: "Evals cut errors", audience: "ML engineers", argument: "Loops beat one-offs.", slideCount: 7 },
  { hook: "12,000 runs later", audience: "Founders", argument: "Scale tells.", slideCount: 7 },
  { hook: "Stop guessing", audience: "PMs", argument: "Measure first.", slideCount: 7 },
];
const passageIdsIn = (req: GenerateRequest) => [...new Set([...JSON.stringify(req.messages).matchAll(/\[P(\d+)\]/g)].map((m) => Number(m[1])))];
const raw = (ids: number[]) => [
  { layout: "cover", slots: { hook: "Evals cut errors" }, claims: [] },
  { layout: "point", slots: { heading: "Fewer errors", body: "Errors fell 31% across 12,000 runs, a long sentence that will not fit." }, claims: [{ text: "Errors fell 31%", kind: "fact", passageIds: ids }] },
  { layout: "point", slots: { heading: "Loops", body: "We ran evals in a loop." }, claims: [{ text: "We ran evals in a loop", kind: "fact", passageIds: ids }] },
  { layout: "closing", slots: { cta: "Follow for more" }, claims: [] },
];
const withN = (slides: ReturnType<typeof raw>) => slides.map((s, i) => ({ ...s, n: i + 1 }));
// The revision shortens slide `n`'s body and returns every other slide as it was.
const revise = (n: number, body: string) => (req: GenerateRequest) =>
  [call("revise_slides", { slides: withN(raw(passageIdsIn(req))).map((s) => (s.n === n ? { ...s, slots: { ...s.slots, body } } : s)) })];

type Reply = ToolCall[] | ((req: GenerateRequest) => ToolCall[]);
// Answers each forced tool from its own queue; the last answer repeats.
function router(queues: Record<string, Reply[]>): ModelProvider & { requests: GenerateRequest[] } {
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

let PNG: Buffer;
beforeAll(async () => {
  PNG = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: "#ffffff" } }).png().toBuffer();
});

const NO_FIT: FitReport = { overflow: [], shrunk: [], figureTooSmall: false };
type FitFn = (input: RenderInput, n: number, finalCall: number) => FitReport;

// Previews (scale 0.4) always succeed; final renders use `fit` and may throw `fail.message`.
function stubRender(fit: FitFn = () => NO_FIT) {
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
      return { n: s.n, path, fit: final ? fit(input, s.n, calls.length) : NO_FIT };
    });
  };
  return { render, calls, fail };
}

async function setup(queues: Record<string, Reply[]>, opts: { fit?: FitFn; presets?: PresetId[]; vision?: boolean } = {}) {
  const db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const model = createModel(db, { name: "M", provider: "anthropic", model: "m", ...(opts.vision === false && { caps: { tools: true, vision: false, computerUse: false } }) });
  const provider = router({ propose_angles: [[call("propose_angles", { angles: ANGLES })]], write_script: [(req) => [call("write_script", { slides: raw(passageIdsIn(req)) })]], ...queues });
  const stub = stubRender(opts.fit);
  const deps = { db, config, providerFor: (): ModelProvider => provider, render: stub.render };
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, deps));
  const { source } = createSource(db, "arxiv", "https://arxiv.org/abs/2401.00001");
  storeRead(db, join(config.studioDir, "sources"), source.id, {
    kind: "arxiv", origin: source.origin, title: "Paper", authors: ["A"], publishedAt: null,
    paragraphs: [{ section: null, text: pad("Errors fell 31% across 12,000 runs.") }, { section: null, text: pad("We ran evals in a loop.") }], images: [],
  }, false);
  const id = (await app.inject({ method: "POST", url: "/api/studio/projects", payload: { title: "Evals: a field guide!", sourceIds: [source.id], modelId: model.id, presets: opts.presets } })).json().id;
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
  return { db, config, deps, app, provider, model, stub, source, id, get, post, approve };
}

const finalRenders = (calls: RenderInput[]) => calls.map((c) => [c.preset, c.slides.map((s) => s.n)]);
const reqsFor = (p: { requests: GenerateRequest[] }, tool: string) => p.requests.filter((r) => r.forceTool === tool);
const textOf = (r: GenerateRequest) => JSON.stringify(r.messages);

describe("render, self-review and check-in 3", () => {
  it("fixes a slide that doesn't fit, re-rendering only that slide, and opens check-in 3", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 31%.")] },
      { fit: (_i, n, k) => (k === 1 && n === 2 ? { overflow: ["body"], shrunk: ["body"], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(finalRenders(t.stub.calls)).toEqual([["carousel-4x5", [1, 2, 3, 4]], ["carousel-4x5", [2]]]);
    const revisions = reqsFor(t.provider, "revise_slides");
    expect(revisions).toHaveLength(1);
    expect(textOf(revisions[0])).toContain("Change only slide 2;");
    expect(textOf(revisions[0])).toContain("Slide 2: Text doesn't fit: body");
    expect(p.slides.map((s: Slide) => s.changedInReview)).toEqual([false, true, false, false]);
    expect(p.slides[1].slots.body).toBe("Errors fell 31%.");
    expect(p.slides.flatMap((s: Slide) => s.issues)).toEqual(["No logo uploaded"]);
    // A review after the fix checks the new render: one before, one after.
    expect(reqsFor(t.provider, "review_slides")).toHaveLength(2);
  });

  it("stops after 2 fix rounds and leaves what still doesn't fit for check-in 3", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 31% across 12,000 runs.")] },
      { fit: (_i, n) => (n === 2 ? { overflow: ["body"], shrunk: ["body"], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(2);
    expect(p.slides[1].issues).toContain("Text doesn't fit: body");
  });

  it("keeps the old slide when the fix is refused, showing the problem at check-in 3", async () => {
    const t = await setup(
      { revise_slides: [[call("revise_slides", { slides: [] })]] },
      { fit: (_i, n) => (n === 2 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(2); // one call plus its retry
    expect(p.slides[1]).toMatchObject({ changedInReview: false, issues: ["Text doesn't fit: body"] });
    expect(p.slides[1].slots.body).toBe(raw([])[1].slots.body);
  });

  it("keeps a fix that breaks a claim's trace, and asks for a source check", async () => {
    const t = await setup(
      { revise_slides: [revise(2, "Errors fell 45%.")] },
      { fit: (_i, n, k) => (k === 1 && n === 2 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) },
    );
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides[1]).toMatchObject({ changedInReview: true, issues: ["Changed in review; check the source"] });
    expect(p.slides[1].claims[0].status).toBe("flagged");
  });

  it("writes a PNG per slide for each preset, and a PDF only where the preset has one", async () => {
    const t = await setup({}, { presets: ["carousel-4x5", "landscape"] });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    const outs = p.outputs.filter((o: any) => o.kind !== "preview").map((o: any) => [o.preset, o.kind, o.slideN]);
    expect(outs).toEqual([
      ["carousel-4x5", "pdf", null], ["carousel-4x5", "png", 1], ["carousel-4x5", "png", 2], ["carousel-4x5", "png", 3], ["carousel-4x5", "png", 4],
      ["landscape", "png", 1], ["landscape", "png", 2], ["landscape", "png", 3], ["landscape", "png", 4],
    ]);
    const pdf = p.outputs.find((o: any) => o.kind === "pdf");
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${pdf.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("fails in rendering when the renderer throws, and Retry resumes the render", async () => {
    const t = await setup({});
    t.stub.fail.message = "font failed to load";
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "rendering", error: "font failed to load" });
    t.stub.fail.message = "";
    expect((await t.post("/finish")).statusCode).toBe(409);
    const retry = await t.post("/retry");
    expect(retry.statusCode).toBe(200);
    await whenIdle(t.id);
    expect((await t.get()).state).toBe("review");
    expect((await t.post("/retry")).statusCode).toBe(409);
  });

  it("skips the visual check for a model without vision, keeping the text-fit check", async () => {
    const t = await setup({}, { vision: false, fit: (_i, n) => (n === 3 ? { overflow: ["body"], shrunk: [], figureTooSmall: false } : NO_FIT) });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(reqsFor(t.provider, "review_slides")).toHaveLength(0);
    expect(p.slides[0].issues).toEqual(["No logo uploaded", "Visual check skipped: this model can't see images"]);
    expect(p.slides[2].issues).toEqual(["Text doesn't fit: body"]);
  });

  it("keeps going when the visual check throws, noting that it was skipped", async () => {
    const t = await setup({ review_slides: [() => { throw new Error("Provider overloaded"); }] });
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides[0].issues).toEqual(["No logo uploaded", "Visual check skipped: Provider overloaded"]);
    expect(reqsFor(t.provider, "revise_slides")).toHaveLength(0);
  });

  it("leaves the existing PNGs untouched when a redo fails on a later preset", async () => {
    const t = await setup({ revise_slides: [revise(3, "Loops win.")] }, { presets: ["carousel-4x5", "square"] });
    await t.approve();
    const pngs = (await t.get()).outputs.filter((o: any) => o.kind === "png");
    const paths = t.db.prepare("select path from studio_outputs where project_id = ? and kind = 'png' order by id").all(t.id).map((r: any) => r.path as string);
    const before = paths.map((f) => readFileSync(f));
    t.deps.render = async (input) => {
      if (input.preset === "square") throw new Error("font failed to load");
      mkdirSync(input.outDir, { recursive: true });
      return input.slides.map((s) => {
        const path = join(input.outDir, `${input.preset}-${s.n}.png`);
        writeFileSync(path, "half-finished redo");
        return { n: s.n, path, fit: NO_FIT };
      });
    };
    const res = await t.post("/slides/3/redo", { comment: "Make slide 3 punchier." });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(pngs).toHaveLength(8);
    expect(paths.map((f) => readFileSync(f))).toEqual(before);
    expect(readdirSync(join(t.config.studioDir, "projects", String(t.id))).sort()).toEqual(["out", "previews"]);
  });

  it("on boot, marks interrupted projects and sources as failed", async () => {
    const t = await setup({});
    setState(t.db, t.id, "rendering", { progress: "Rendering slides" });
    t.db.prepare("update studio_sources set status = 'reading' where id = ?").run(t.source.id);
    expect(recoverStudio(t.db)).toBe(1);
    expect(getProject(t.db, t.id)).toMatchObject({ state: "failed", failedFrom: "rendering", error: "Agent Hub stopped while this was running. Press Retry." });
    expect(getSource(t.db, t.source.id)).toMatchObject({ status: "failed", error: "Agent Hub stopped while reading this. Press Refresh." });
  });

  it("downloads every PNG and PDF as one zip", async () => {
    const t = await setup({});
    await t.approve();
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/download` });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
    expect(res.headers["content-disposition"]).toBe('attachment; filename="evals-a-field-guide.zip"');
    const files = Object.keys(unzipSync(new Uint8Array(res.rawPayload))).sort();
    expect(files).toEqual(["carousel-4x5.pdf", "carousel-4x5/1.png", "carousel-4x5/2.png", "carousel-4x5/3.png", "carousel-4x5/4.png"]);
  });

  it("redoes one slide from a comment, re-renders it for every preset and rebuilds the PDF", async () => {
    const t = await setup(
      {
        extract_rules: [[call("extract_rules", { pieceOnly: "Make slide 3 punchier.", always: [], settings: {} })]],
        revise_slides: [revise(3, "Loops win.")],
      },
      { presets: ["carousel-4x5", "square"] },
    );
    await t.approve();
    const before = (await t.get()).outputs.find((o: any) => o.preset === "square" && o.kind === "pdf");
    const res = await t.post("/slides/3/redo", { comment: "Make slide 3 punchier." });
    expect(res.statusCode).toBe(200);
    expect(textOf(reqsFor(t.provider, "revise_slides")[0])).toContain("Change only slide 3;");
    expect(finalRenders(t.stub.calls).slice(2)).toEqual([["carousel-4x5", [3]], ["square", [3]]]);
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.slides.map((s: Slide) => s.slots.body ?? null)).toEqual([null, raw([])[1].slots.body, "Loops win.", null]);
    const after = p.outputs.find((o: any) => o.preset === "square" && o.kind === "pdf");
    expect(after.createdAt).toBeGreaterThanOrEqual(before.createdAt);
    expect(p.outputs.filter((o: any) => o.kind === "pdf")).toHaveLength(2);
    expect(t.db.prepare("select checkin, comment from studio_checkins where project_id = ? and checkin = 3").all(t.id)).toEqual([{ checkin: 3, comment: "Make slide 3 punchier." }]);
  });

  it("branches into a new project with the same sources, model and presets", async () => {
    const t = await setup({}, { presets: ["square"] });
    await t.approve();
    const res = await t.post("/branch");
    expect(res.statusCode).toBe(200);
    const b = res.json();
    expect(b).toMatchObject({ title: "Evals: a field guide! (branch)", sourceIds: [t.source.id], modelId: t.model.id, presets: ["square"], state: "reading" });
    await whenIdle(b.id);
    expect(getProject(t.db, b.id)!.state).toBe("angles");
  });

  it("re-renders on request and finishes", async () => {
    const t = await setup({});
    await t.approve();
    expect((await t.post("/rerender", { presets: ["square"] })).statusCode).toBe(200);
    await whenIdle(t.id);
    const p = await t.get();
    expect(p).toMatchObject({ state: "review", presets: ["square"] });
    expect(p.outputs.filter((o: any) => o.kind !== "preview").every((o: any) => o.preset === "square")).toBe(true);
    expect((await t.post("/finish")).statusCode).toBe(200);
    expect((await t.get()).state).toBe("done");
    expect((await t.post("/slides/2/redo", { comment: "x" })).statusCode).toBe(409);
  });
});

describe("reviewSlides", () => {
  it("lists deterministic problems first, then the model's, dropping unknown slides; images go at 540 px", async () => {
    const provider = router({ review_slides: [[call("review_slides", { problems: [{ n: 2, issue: "Heading is grey on grey" }, { n: 9, issue: "ghost" }] })]] });
    const dir = mkdtempSync(join(tmpdir(), "ah-"));
    const slides = withN(raw([])).map((s): Slide => ({ ...s, layout: s.layout as Slide["layout"], figureImageId: null, take: null, claims: [], issues: [], changedInReview: false }));
    const pngs = slides.map((s) => {
      const path = join(dir, `${s.n}.png`);
      writeFileSync(path, PNG);
      return { n: s.n, path, fit: s.n === 3 ? { overflow: ["heading", "body"], shrunk: [], figureTooSmall: true } : NO_FIT };
    });
    const problems = await reviewSlides(provider, slides, pngs, [{ id: 1, text: "No emoji.", status: "active", replacedBy: null, projectId: null, checkin: null, createdAt: 0 }], DEFAULT_KIT);
    expect(problems).toEqual([
      { n: 1, issue: "No logo uploaded" },
      { n: 3, issue: "Text doesn't fit: heading, body" },
      { n: 3, issue: "Figure too small to read" },
      { n: 2, issue: "Heading is grey on grey" },
    ]);
    const req = provider.requests[0];
    expect(req.forceTool).toBe("review_slides");
    expect(textOf(req)).toContain("No emoji.");
    const images = req.messages.flatMap((m) => (m.role === "user" ? m.content : [])).filter((c) => c.type === "image");
    expect(images).toHaveLength(4);
    const meta = await sharp(Buffer.from((images[0] as any).base64, "base64")).metadata();
    expect(meta.width).toBe(540);
  });
});
