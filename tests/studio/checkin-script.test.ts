import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { createModel } from "../../server/providers/registry";
import type { GenerateRequest, ModelProvider } from "../../server/providers/types";
import { createSource, getPassages, storeRead } from "../../studio/library/store";
import { getProject } from "../../studio/create/projects";
import type { RenderFn, RenderInput } from "../../studio/create/render";
import { renderPreviews, whenIdle, whenPreviewsIdle } from "../../studio/create/runner";
import { reviseSlides, RevisionRefusedError, type ScriptCtx } from "../../studio/create/script";
import { studioRoutes } from "../../studio/routes";
import { DEFAULT_SETTINGS, listRules } from "../../studio/style/store";
import type { Passage, Slide } from "../../studio/types";
import { call, scriptedProvider, type Turn } from "../helpers/scripted-provider";
import { tempDb } from "../helpers/db";

const pad = (s: string) => `${s} ${"Background detail that pads this paragraph out to a full passage length. ".repeat(4)}`;
const ANGLES = [
  { hook: "Evals cut errors", audience: "ML engineers", argument: "Loops beat one-offs.", slideCount: 7 },
  { hook: "12,000 runs later", audience: "Founders", argument: "Scale tells.", slideCount: 7 },
  { hook: "Stop guessing", audience: "PMs", argument: "Measure first.", slideCount: 7 },
];
const passageIdsIn = (req: GenerateRequest) => [...JSON.stringify(req.messages).matchAll(/\[P(\d+)\]/g)].map((m) => Number(m[1]));
const raw = (ids: number[], flagged: boolean) => [
  { layout: "cover", slots: { hook: "Evals cut errors" }, claims: [] },
  { layout: "point", slots: { heading: "Fewer errors", body: "Errors fell 31% across 12,000 runs." }, claims: [{ text: "Errors fell 31%", kind: "fact", passageIds: flagged ? [] : ids }] },
  { layout: "point", slots: { heading: "Loops", body: "We ran evals in a loop." }, claims: [{ text: "We ran evals in a loop", kind: "fact", passageIds: ids }] },
  { layout: "closing", slots: { cta: "Follow for more" }, claims: [] },
];
const script = (flagged = false): Turn => (req) => [call("write_script", { slides: raw(passageIdsIn(req), flagged) })];

function stubRender(fail?: string) {
  const calls: RenderInput[] = [];
  const render: RenderFn = async (input) => {
    calls.push(input);
    if (fail) throw new Error(fail);
    mkdirSync(input.outDir, { recursive: true });
    return input.slides.map((s) => {
      const path = join(input.outDir, `${input.preset}-${s.n}.png`);
      writeFileSync(path, `png ${s.n}`);
      return { n: s.n, path, fit: { overflow: [], shrunk: [], figureTooSmall: false, contentShare: null } };
    });
  };
  return { render, calls };
}

async function library(turns: Turn[], fail?: string) {
  const db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const model = createModel(db, { name: "M", provider: "anthropic", model: "m" });
  const provider = scriptedProvider(turns);
  const stub = stubRender(fail);
  const deps = { db, config, providerFor: (): ModelProvider => provider, render: stub.render, animate: async () => { throw new Error("no animation in these tests"); } };
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, deps));
  const add = (origin: string, paragraphs: string[]) => {
    const { source } = createSource(db, "arxiv", origin);
    storeRead(db, join(config.studioDir, "sources"), source.id, {
      kind: "arxiv", origin, title: "Paper", authors: ["A"], publishedAt: null, paragraphs: paragraphs.map((text) => ({ section: null, text })), images: [],
    }, false);
    return source;
  };
  return { db, deps, app, provider, model, stub, add };
}

// A project at check-in 2, with the script written and its previews rendered.
async function atScript(after: Turn[] = [], opts: { flagged?: boolean; fail?: string } = {}) {
  const lib = await library([[call("propose_angles", { angles: ANGLES })], script(opts.flagged), ...after], opts.fail);
  const source = lib.add("https://arxiv.org/abs/2401.00001", [pad("Errors fell 31% across 12,000 runs."), pad("We ran evals in a loop.")]);
  const id = (await lib.app.inject({ method: "POST", url: "/api/studio/projects", payload: { sourceIds: [source.id], modelId: lib.model.id } })).json().id;
  await whenIdle(id);
  await lib.app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
  await whenIdle(id);
  await whenPreviewsIdle(id);
  const get = async () => (await lib.app.inject({ url: `/api/studio/projects/${id}` })).json();
  expect((await get()).state).toBe("script");
  return { ...lib, id, source, get };
}

describe("check-in 2: script", () => {
  it("renders rough previews of the first preset after the script, and serves them", async () => {
    const { app, id, stub, get } = await atScript();
    expect(stub.calls).toHaveLength(1);
    expect(stub.calls[0]).toMatchObject({ preset: "carousel-4x5", scale: 0.4 });
    expect(stub.calls[0].outDir).toContain(join("projects", String(id), "previews"));
    const p = await get();
    expect(p.outputs.map((o: any) => [o.kind, o.slideN])).toEqual([["preview", 1], ["preview", 2], ["preview", 3], ["preview", 4]]);
    const img = await app.inject({ url: `/api/studio/projects/${id}/previews/2` });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.body).toBe("png 2");
    expect((await app.inject({ url: `/api/studio/projects/${id}/previews/9` })).statusCode).toBe(404);
  });

  it("keeps the project at check-in 2 when previews fail, noting it in progress", async () => {
    const { get } = await atScript([], { fail: "no browser" });
    expect(await get()).toMatchObject({ state: "script", progress: "Previews failed: no browser", outputs: [] });
  });

  it("clears the previews-failed note once previews render", async () => {
    const { deps, id, get } = await atScript([], { fail: "no browser" });
    deps.render = stubRender().render;
    await renderPreviews(deps, id);
    const p = await get();
    expect(p).toMatchObject({ state: "script", progress: null });
    expect(p.outputs).toHaveLength(4);
  });

  it("refuses approval while a claim is flagged, then approves once it's kept", async () => {
    const { app, id, get } = await atScript([], { flagged: true });
    const approve = () => app.inject({ method: "POST", url: `/api/studio/projects/${id}/approve` });
    const refused = await approve();
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: "1 claim is still flagged", flagged: [{ n: 2, claim: "Errors fell 31%" }] });

    const keep = (n: number, claim: number) => app.inject({ method: "POST", url: `/api/studio/projects/${id}/slides/${n}/keep`, payload: { claim } });
    expect((await keep(9, 0)).statusCode).toBe(404);
    expect((await keep(2, 5)).statusCode).toBe(404);
    expect((await keep(3, 0)).statusCode).toBe(409);
    const kept = await keep(2, 0);
    expect(kept.statusCode).toBe(200);
    expect((await get()).slides[1].claims[0]).toMatchObject({ status: "kept", keptAt: expect.any(Number) });

    const ok = await approve();
    expect(ok.statusCode).toBe(200);
    // The infographic and diagrams are planned first; the carousel renders next.
    expect(["deriving", "rendering"]).toContain(ok.json().state);
    await whenIdle(id);
  });

  it("applies direct edits: cut a slide, renumber, flag an untraced number, re-render previews", async () => {
    const { app, id, get, stub } = await atScript();
    const slides: Slide[] = (await get()).slides;
    const edited = [slides[0], { ...slides[1], slots: { ...slides[1].slots, body: "Errors fell 45% across 12,000 runs." } }, slides[3]];
    const res = await app.inject({ method: "PUT", url: `/api/studio/projects/${id}/slides`, payload: { slides: edited } });
    expect(res.statusCode).toBe(200);
    expect(res.json().slides.map((s: Slide) => s.n)).toEqual([1, 2, 3]);
    expect(res.json().slides[1].claims[0]).toMatchObject({ status: "flagged", reason: "Number not in source: 45%" });
    await whenPreviewsIdle(id);
    expect(stub.calls).toHaveLength(2);
    expect(stub.calls[1].slides.map((s) => s.n)).toEqual([1, 2, 3]);
    expect((await get()).outputs.filter((o: any) => o.kind === "preview").map((o: any) => o.slideN)).toEqual([1, 2, 3]);

    const bad = await app.inject({ method: "PUT", url: `/api/studio/projects/${id}/slides`, payload: { slides: [{ ...slides[0], layout: "banner" }, slides[3]] } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/unknown layout/);
  });

  it("keeps a kept claim through an unrelated edit, and rechecks it when its slide changes", async () => {
    const { app, id, get } = await atScript([], { flagged: true });
    await app.inject({ method: "POST", url: `/api/studio/projects/${id}/slides/2/keep`, payload: { claim: 0 } });
    const put = async (slides: Slide[]) => (await app.inject({ method: "PUT", url: `/api/studio/projects/${id}/slides`, payload: { slides } })).json().slides as Slide[];
    const slides: Slide[] = (await get()).slides;

    // Reordered and slide 3 edited; slide 2 is untouched.
    const moved = await put([slides[0], { ...slides[2], slots: { heading: "Loops", body: "We ran evals in loops." } }, slides[1], slides[3]]);
    expect(moved[2].claims[0]).toMatchObject({ text: "Errors fell 31%", status: "kept" });

    // A client can't keep a claim by sending its status.
    const forged = await put(moved.map((s, i) => (i === 1 ? { ...s, claims: [{ ...s.claims[0], passageIds: [], status: "kept", keptAt: 1 }] } : s)));
    expect(forged[1].claims[0]).toMatchObject({ status: "flagged" });

    const changed = await put(forged.map((s, i) => (i === 2 ? { ...s, slots: { ...s.slots, heading: "Far fewer errors" } } : s)));
    expect(changed[2].claims[0]).toMatchObject({ status: "flagged", reason: "No source passage", keptAt: null });
  });

  it("saves the 'always' part of a comment and revises the slides with the rest", async () => {
    const revised: Turn = (req) => {
      const [cover, two, three, closing] = raw(passageIdsIn(req), false);
      return [call("revise_slides", { slides: [{ n: 1, ...cover }, { n: 2, ...two, slots: { heading: "Fewer errors", body: "Errors fell 31%." } }, { n: 3, ...three }, { n: 4, ...closing, slots: { cta: "What would you test first?" } }] })];
    };
    const { db, app, id, provider, get, stub } = await atScript([
      [call("extract_rules", { pieceOnly: "Make slide 2 shorter.", always: [{ text: "Always end with a question.", replaces: [] }], settings: {} })],
      revised,
    ]);
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${id}/comment`, payload: { comment: "always end with a question; make slide 2 shorter" } });
    expect(res.statusCode).toBe(200);
    expect(res.json().savedRules).toEqual([expect.objectContaining({ text: "Always end with a question.", projectId: id, checkin: 2 })]);
    expect(listRules(db).map((r) => r.text)).toEqual(["Always end with a question."]);
    const req = provider.requests.at(-1)!;
    expect(req.forceTool).toBe("revise_slides");
    expect(JSON.stringify(req.messages)).toContain("slide 2 shorter");
    expect(req.system).toContain("Always end with a question.");
    const p = await get();
    expect(p.state).toBe("script");
    expect(p.slides[1].slots.body).toBe("Errors fell 31%.");
    expect(p.slides[3].slots).toEqual({ cta: "What would you test first?", credits: "Sources: Paper — A" });
    expect(db.prepare("select checkin, comment from studio_checkins where project_id = ? and checkin = 2").all(id)).toEqual([{ checkin: 2, comment: "always end with a question; make slide 2 shorter" }]);
    await whenPreviewsIdle(id);
    expect(stub.calls).toHaveLength(2);
  });

  it("allows check-in 2 actions only at check-in 2", async () => {
    const lib = await library([[call("propose_angles", { angles: ANGLES })]]);
    const source = lib.add("https://arxiv.org/abs/2401.00002", [pad("Errors fell 31%.")]);
    const id = (await lib.app.inject({ method: "POST", url: "/api/studio/projects", payload: { sourceIds: [source.id], modelId: lib.model.id } })).json().id;
    await whenIdle(id);
    expect(getProject(lib.db, id)!.state).toBe("angles");
    const slides = raw([], false);
    expect((await lib.app.inject({ method: "PUT", url: `/api/studio/projects/${id}/slides`, payload: { slides } })).statusCode).toBe(409);
    expect((await lib.app.inject({ method: "POST", url: `/api/studio/projects/${id}/approve` })).statusCode).toBe(409);
    expect((await lib.app.inject({ method: "POST", url: `/api/studio/projects/${id}/comment`, payload: { comment: "x" } })).statusCode).toBe(409);
    expect((await lib.app.inject({ method: "POST", url: `/api/studio/projects/${id}/slides/1/keep`, payload: { claim: 0 } })).statusCode).toBe(409);
  });
});

describe("reviseSlides", () => {
  const passages = new Map<number, Passage>([[1, { id: 1, sourceId: 1, n: 1, section: null, text: "Errors fell 31% across 12,000 runs." }]]);
  const ctx: ScriptCtx = { sourceText: "[P1] Errors fell 31% across 12,000 runs.", rules: [], settings: DEFAULT_SETTINGS, passageIds: new Set([1]), imageIds: new Set(), sources: [], passages };
  const slide = (n: number, layout: Slide["layout"], slots: Record<string, unknown>, claims: Slide["claims"] = []): Slide => ({
    n, layout, slots, figureImageId: null, take: null, claims, issues: [], changedInReview: false,
  });
  const kept = { text: "Errors fell 31%", kind: "fact" as const, passageIds: [], status: "kept" as const, reason: null, keptAt: 5 };
  const old = [
    slide(1, "cover", { hook: "Evals" }),
    slide(2, "point", { heading: "Fewer errors", body: "Errors fell 31% across 12,000 runs." }, [{ text: "Errors fell 31%", kind: "fact", passageIds: [1], status: "traced", reason: null, keptAt: null }]),
    slide(3, "point", { heading: "Kept", body: "Errors fell 31%." }, [kept]),
    slide(4, "closing", { cta: "Follow" }),
  ];
  const out = (o: Slide) => ({ n: o.n, layout: o.layout, slots: o.slots, claims: o.claims.map(({ text, kind, passageIds }) => ({ text, kind, passageIds })) });

  it("refuses a revision that rewrites a slide it wasn't asked to, keeping the old slides", async () => {
    const rewrite = [call("revise_slides", { slides: [out(old[0]), out(old[1]), { ...out(old[2]), slots: { heading: "Changed", body: "Errors fell 31%." } }, out(old[3])] })];
    const provider = scriptedProvider([rewrite, rewrite]);
    const err = await reviseSlides(provider, ctx, old, "Tighten slide 2.", [2]).catch((e) => e);
    expect(err).toBeInstanceOf(RevisionRefusedError);
    expect(err.message).toMatch(/refused/i);
    expect(err.message).toMatch(/slide 3/);
    expect(err.slides).toEqual(old);
    expect(provider.requests).toHaveLength(2);
    expect(JSON.stringify(provider.requests[1].messages)).toMatch(/slide 3/);
  });

  it("splits a target slide and keeps the untouched ones as they were", async () => {
    const split = [call("revise_slides", { slides: [
      out(old[0]),
      { layout: "point", slots: { heading: "Fewer errors", body: "Errors fell 31%." }, claims: [{ text: "Errors fell 31%", kind: "fact", passageIds: [1] }] },
      { layout: "point", slots: { heading: "At scale", body: "Across 12,000 runs." }, claims: [{ text: "Across 12,000 runs", kind: "fact", passageIds: [1] }] },
      out(old[2]),
      out(old[3]),
    ] })];
    const provider = scriptedProvider([split]);
    const slides = await reviseSlides(provider, ctx, old, "Split slide 2.", [2]);
    expect(slides.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(slides[3].claims[0]).toEqual(kept);
    expect(slides[2].claims[0].status).toBe("traced");
    const tool = provider.requests[0].tools[0] as any;
    expect(tool.name).toBe("revise_slides");
    expect(tool.parameters.properties.slides.items.properties.n).toBeDefined();
  });
});

describe("passage gloss", () => {
  it("glosses a Chinese passage once and caches it; English needs no gloss", async () => {
    const { app, provider, model, add, db } = await library(["Errors fell 31% across 12,000 runs."]);
    const zh = add("https://arxiv.org/abs/2401.00003", ["错误率在一万二千次运行中下降了百分之三十一。"]);
    const en = add("https://arxiv.org/abs/2401.00004", ["Errors fell 31%."]);
    const [zhP] = getPassages(db, [zh.id]);
    const [enP] = getPassages(db, [en.id]);

    expect((await app.inject({ url: `/api/studio/passages/${zhP.id}` })).statusCode).toBe(400);
    const first = await app.inject({ url: `/api/studio/passages/${zhP.id}?modelId=${model.id}` });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ id: zhP.id, text: zhP.text, gloss: "Errors fell 31% across 12,000 runs." });
    const again = await app.inject({ url: `/api/studio/passages/${zhP.id}` });
    expect(again.json().gloss).toBe("Errors fell 31% across 12,000 runs.");
    expect(provider.requests).toHaveLength(1);
    expect(provider.requests[0].tools).toEqual([]);

    expect((await app.inject({ url: `/api/studio/passages/${enP.id}` })).json()).toMatchObject({ id: enP.id, gloss: null });
    expect(provider.requests).toHaveLength(1);
    expect((await app.inject({ url: "/api/studio/passages/99999" })).statusCode).toBe(404);
  });

  it("uses the most recent project's model when none is given", async () => {
    const { app, provider, model, add, db } = await library([[call("propose_angles", { angles: ANGLES })], "A gloss."]);
    const zh = add("https://arxiv.org/abs/2401.00005", ["错误率下降了。"]);
    const id = (await app.inject({ method: "POST", url: "/api/studio/projects", payload: { sourceIds: [zh.id], modelId: model.id } })).json().id;
    await whenIdle(id);
    const [p] = getPassages(db, [zh.id]);
    const res = await app.inject({ url: `/api/studio/passages/${p.id}` });
    expect(res.json().gloss).toBe("A gloss.");
    expect(provider.requests).toHaveLength(2);
  });
});
