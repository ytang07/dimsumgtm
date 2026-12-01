import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { createModel } from "../../server/providers/registry";
import type { GenerateRequest, ModelProvider } from "../../server/providers/types";
import { createSource, storeRead } from "../../studio/library/store";
import { BusyError, runStage, whenIdle } from "../../studio/create/runner";
import { getProject } from "../../studio/create/projects";
import { studioRoutes } from "../../studio/routes";
import { listRules } from "../../studio/style/store";
import { call, scriptedProvider, type Turn } from "../helpers/scripted-provider";
import { tempDb } from "../helpers/db";

const pad = (s: string) => `${s} ${"Background detail that pads this paragraph out to a full passage length. ".repeat(4)}`;
const ANGLES = [
  { hook: "Evals cut errors", audience: "ML engineers", argument: "Loops beat one-offs.", slideCount: 7 },
  { hook: "12,000 runs later", audience: "Founders", argument: "Scale tells.", slideCount: 40 },
  { hook: "Stop guessing", audience: "PMs", argument: "Measure first.", slideCount: 2 },
];
const anglesTurn = call("propose_angles", { angles: ANGLES });
const passageIdsIn = (req: GenerateRequest) => [...JSON.stringify(req.messages).matchAll(/\[P(\d+)\]/g)].map((m) => Number(m[1]));
const script = (ids: (req: GenerateRequest) => number[], layout = "point"): Turn => (req) => [
  call("write_script", {
    slides: [
      { layout: "cover", slots: { hook: "Evals cut errors" }, claims: [] },
      { layout, slots: { heading: "Fewer errors", body: "Errors fell 31% across 12,000 runs." }, take: "I'd start here.", claims: [{ text: "Errors fell 31%", kind: "fact", passageIds: ids(req) }] },
      { layout: "closing", slots: { cta: "Follow for more" }, claims: [] },
    ],
  }),
];

async function setup(turns: Turn[]) {
  const db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const model = createModel(db, { name: "M", provider: "anthropic", model: "m" });
  const provider = scriptedProvider(turns);
  // Previews render after the script; these tests don't look at them.
  const deps = { db, config, providerFor: (): ModelProvider => provider, render: async () => [], planDiagrams: async () => {} };
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, deps));
  const { source } = createSource(db, "arxiv", "https://arxiv.org/abs/2401.00001");
  storeRead(db, join(config.studioDir, "sources"), source.id, {
    kind: "arxiv", origin: source.origin, title: "Paper", authors: ["A", "B", "C", "D"], publishedAt: null,
    paragraphs: [{ section: "Results", text: pad("Errors fell 31% across 12,000 runs.") }, { section: "Method", text: pad("We ran evals in a loop.") }], images: [],
  }, false);
  const create = () => app.inject({ method: "POST", url: "/api/studio/projects", payload: { sourceIds: [source.id], modelId: model.id } });
  return { db, deps, app, provider, model, source, create };
}

describe("studio pipeline: angles and script", () => {
  it("goes from sources to three angles to a traced script with credits", async () => {
    const { app, provider, create } = await setup([[anglesTurn], script(passageIdsIn)]);
    const res = await create();
    expect(res.statusCode).toBe(200);
    const id = res.json().id;
    expect(res.json()).toMatchObject({ title: "Paper", state: "reading", presets: ["carousel-4x5", "carousel-3x4", "shorts-9x16"], formats: { carousel: true, infographic: true, diagram: true } });
    await whenIdle(id);
    const p = (await app.inject({ url: `/api/studio/projects/${id}` })).json();
    expect(p.state).toBe("angles");
    expect(p.angles).toHaveLength(3);
    expect(p.angles.map((a: any) => a.slideCount)).toEqual([7, 10, 5]);
    expect(p.contextNote).toBeNull();

    const pick = await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 1 } });
    expect(pick.json()).toMatchObject({ savedRules: [] });
    await whenIdle(id);
    const after = (await app.inject({ url: `/api/studio/projects/${id}` })).json();
    expect(after).toMatchObject({ state: "script", chosenAngle: { ...ANGLES[1], slideCount: 10 }, outputs: [] });
    expect(after.usage).toEqual({ inputTokens: 20, outputTokens: 4 });
    expect(after.slides[0].layout).toBe("cover");
    expect(after.slides.map((s: any) => s.n)).toEqual([1, 2, 3]);
    expect(after.slides[1]).toMatchObject({ take: "I'd start here.", claims: [{ status: "traced", reason: null }] });
    expect(after.slides.at(-1).slots.credits).toBe("Sources: Paper — A, B, C et al.");
    const late = await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
    expect(late.statusCode).toBe(409);
    expect((await app.inject({ url: `/api/studio/projects/${id}` })).json()).toMatchObject({ state: "script", chosenAngle: { hook: ANGLES[1].hook } });

    const sys = provider.requests[1].system;
    expect(sys).toContain("30 words");
    expect(sys).toMatch(/take/i);
    expect(sys).toMatch(/don't invent|do not invent/i);
    expect(sys).toContain("comparison:");
  });

  it("drops a foreign passage id and flags the claim", async () => {
    const { app, create } = await setup([[anglesTurn], script(() => [99999])]);
    const id = (await create()).json().id;
    await whenIdle(id);
    await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
    await whenIdle(id);
    const slides = (await app.inject({ url: `/api/studio/projects/${id}` })).json().slides;
    expect(slides[1].claims[0]).toMatchObject({ passageIds: [], status: "flagged", reason: "No source passage" });
  });

  it("retries once on an unknown layout, then fails the stage with the error", async () => {
    const { app, provider, create } = await setup([[anglesTurn], script(passageIdsIn, "banner"), script(passageIdsIn, "banner")]);
    const id = (await create()).json().id;
    await whenIdle(id);
    await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
    await whenIdle(id);
    const p = (await app.inject({ url: `/api/studio/projects/${id}` })).json();
    expect(p).toMatchObject({ state: "failed", failedFrom: "scripting" });
    expect(p.error).toMatch(/unknown layout/i);
    expect(provider.requests).toHaveLength(3);
    expect(JSON.stringify(provider.requests[2].messages)).toMatch(/unknown layout/i);
  });

  it("fails with a readable error when the model keeps returning two angles", async () => {
    const two = call("propose_angles", { angles: ANGLES.slice(0, 2) });
    const { app, create } = await setup([[two], [two]]);
    const id = (await create()).json().id;
    await whenIdle(id);
    const p = (await app.inject({ url: `/api/studio/projects/${id}` })).json();
    expect(p).toMatchObject({ state: "failed", failedFrom: "reading" });
    expect(p.error).toMatch(/^Couldn't get three angles from the model: angles: .*3/);
    expect(p.error).not.toContain('"code":');
    expect(p.error).not.toContain("[");
  });

  it("retries once on an unknown image id, then fails naming it", async () => {
    const figure: Turn = () => [call("write_script", { slides: [
      { layout: "cover", slots: { hook: "Evals" }, claims: [] },
      { layout: "figure", slots: { caption: "The chart" }, figureImageId: 999, claims: [] },
      { layout: "closing", slots: { cta: "Follow" }, claims: [] },
    ] })];
    const { app, create } = await setup([[anglesTurn], figure, figure]);
    const id = (await create()).json().id;
    await whenIdle(id);
    await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { pick: 0 } });
    await whenIdle(id);
    const p = (await app.inject({ url: `/api/studio/projects/${id}` })).json();
    expect(p).toMatchObject({ state: "failed", failedFrom: "scripting" });
    expect(p.error).toMatch(/unknown image id 999/);
  });

  it("saves an 'always' comment as a rule and re-proposes angles", async () => {
    const { db, app, provider, create } = await setup([
      [anglesTurn],
      [call("extract_rules", { pieceOnly: "Aim it at engineers.", always: [{ text: "Always open with a number.", replaces: [] }], settings: {} })],
      [anglesTurn],
    ]);
    const id = (await create()).json().id;
    await whenIdle(id);
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${id}/angles`, payload: { comment: "Aim it at engineers. Always open with a number." } });
    expect(res.statusCode).toBe(200);
    expect(res.json().savedRules).toEqual([expect.objectContaining({ text: "Always open with a number.", projectId: id, checkin: 1 })]);
    await whenIdle(id);
    expect(getProject(db, id)!.state).toBe("angles");
    expect(listRules(db).map((r) => r.text)).toEqual(["Always open with a number."]);
    const again = provider.requests[2];
    expect(again.system).toContain("Always open with a number.");
    expect(JSON.stringify(again.messages)).toContain("Aim it at engineers.");
    expect(JSON.stringify(again.messages)).toContain("Evals cut errors");
    expect(db.prepare("select checkin, comment from studio_checkins where project_id = ?").all(id)).toEqual([{ checkin: 1, comment: "Aim it at engineers. Always open with a number." }]);
  });

  it("refuses a project without ready sources or with an unknown model", async () => {
    const { db, app, model, source } = await setup([[anglesTurn]]);
    const post = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: "/api/studio/projects", payload });
    const { source: pending } = createSource(db, "blog", "https://b.com/still-reading");
    const notReady = await post({ sourceIds: [source.id, pending.id], modelId: model.id });
    expect(notReady.statusCode).toBe(400);
    expect(notReady.json().error).toContain("https://b.com/still-reading");
    expect((await post({ sourceIds: [], modelId: model.id })).statusCode).toBe(400);
    expect((await post({ sourceIds: [source.id], modelId: 999 })).statusCode).toBe(400);
    expect((await app.inject({ url: "/api/studio/projects" })).json()).toEqual([]);
  });

  it("runs one stage at a time per project", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { deps, create } = await setup([]);
    const slow: ModelProvider = { generate: async () => { await gate; return { toolCalls: [anglesTurn], usage: { inputTokens: 1, outputTokens: 1 }, stop: "tool_use" }; } };
    deps.providerFor = () => slow;
    const id = (await create()).json().id;
    await expect(runStage(deps, id, "angles")).rejects.toBeInstanceOf(BusyError);
    release();
    await whenIdle(id);
    expect(getProject(deps.db, id)!.state).toBe("angles");
  });
});
