import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { openDb } from "../../server/db/client";
import { MIGRATIONS } from "../../server/db/schema";
import { saveBrand } from "../../studio/style/store";
import { getInfographic, getProject, recoverStudio, saveDiagrams, setState } from "../../studio/create/projects";
import { whenIdle } from "../../studio/create/runner";
import { studioRoutes } from "../../studio/routes";
import { call } from "../helpers/scripted-provider";
import type { FitReport, InfographicInput } from "../../studio/create/render";
import { passageIdsIn, PNG, raw, reqsFor, revise, setup, textOf, withN } from "./helpers";

const states = (t: Awaited<ReturnType<typeof setup>>) => t.db.prepare("select state from studio_projects where id = ?").pluck().get(t.id);

describe("the formats pipeline", () => {
  it("makes the carousel, then plans and makes the infographic and diagrams, then opens check-in 3", async () => {
    const t = await setup({});
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review", derivedStale: false });
    expect(t.formats.derives).toEqual([{ n: 4, note: null }]);
    expect(t.formats.produces).toBe(1);
    expect(t.stub.calls).toHaveLength(1);
  });

  it("pauses after the carousel when asked, and Continue passes the comment on", async () => {
    const t = await setup(
      { extract_rules: [[call("extract_rules", { pieceOnly: "Focus the diagram on the loop.", always: [], settings: {} })]] },
      { pauseAfterCarousel: true },
    );
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "carousel" });
    // Planned before the carousel, so its build-up is in it; Continue makes the rest without planning again.
    expect(t.formats.derives).toEqual([{ n: 4, note: null }]);
    expect(t.formats.produces).toBe(0);
    expect((await t.post("/derive")).statusCode).toBe(409);
    const res = await t.post("/continue", { comment: "Focus the diagram on the loop." });
    expect(res.statusCode).toBe(200);
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review", diagramNote: "Focus the diagram on the loop." });
    expect(t.formats.derives).toHaveLength(1);
    expect(t.formats.produces).toBe(1);
    expect(t.db.prepare("select checkin, comment from studio_checkins where project_id = ? and checkin = 4").all(t.id)).toEqual([{ checkin: 4, comment: "Focus the diagram on the loop." }]);
  });

  it("Continue works without a comment, and only at the carousel check-in", async () => {
    const t = await setup({}, { pauseAfterCarousel: true });
    expect((await t.post("/continue")).statusCode).toBe(409);
    await t.approve();
    expect((await t.post("/continue")).statusCode).toBe(200);
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.formats.derives).toEqual([{ n: 4, note: null }]);
    expect(t.formats.produces).toBe(1);
  });

  it("skips the carousel render when the carousel isn't wanted, but still plans from the approved script", async () => {
    const t = await setup({}, { formats: { carousel: false, infographic: true, diagram: true }, pauseAfterCarousel: true });
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.stub.calls).toHaveLength(0);
    expect(t.formats.derives).toHaveLength(1);
  });

  it("goes straight to check-in 3 when only the carousel is wanted", async () => {
    const t = await setup({}, { formats: { carousel: true, infographic: false, diagram: false } });
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.formats.derives).toHaveLength(0);
    expect(t.formats.produces).toBe(0);
  });

  it("a slide redo marks the infographic and diagrams out of date; Update plans them again", async () => {
    const t = await setup({
      extract_rules: [[call("extract_rules", { pieceOnly: "Punchier.", always: [], settings: {} })]],
      revise_slides: [revise(3, "Loops win.")],
    });
    await t.approve();
    const res = await t.post("/slides/3/redo", { comment: "Punchier." });
    expect(res.statusCode).toBe(200);
    expect(res.json().derivedStale).toBe(true);
    expect(t.formats.derives).toHaveLength(1);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const inner = t.deps.derive!;
    t.deps.derive = async (...args) => {
      await held;
      return inner(...args);
    };
    expect((await t.post("/derive")).statusCode).toBe(200);
    expect((await t.post("/derive")).statusCode).toBe(409);
    expect((await t.post("/slides/2/redo", { comment: "x" })).statusCode).toBe(409);
    release();
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review", derivedStale: false });
    expect(t.formats.derives).toHaveLength(2);
  });

  it("a re-render re-makes the formats from their specs without planning them again", async () => {
    const t = await setup({});
    await t.approve();
    await t.post("/rerender");
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.formats.derives).toHaveLength(1);
    expect(t.formats.produces).toBe(2);
  });

  it("a failure while planning or making is retried from that step", async () => {
    const t = await setup({});
    t.formats.fail.produce = "Chrome crashed";
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "producing", error: "Chrome crashed" });
    t.formats.fail.produce = "";
    expect((await t.post("/retry")).statusCode).toBe(200);
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.stub.calls).toHaveLength(1); // the carousel wasn't rendered again
    expect(t.formats.derives).toHaveLength(1); // nor planned again: only the making is retried
  });

  it("on boot, a project cut off while planning or making is marked failed", async () => {
    const t = await setup({});
    await t.approve();
    setState(t.db, t.id, "producing");
    recoverStudio(t.db);
    expect(getProject(t.db, t.id)).toMatchObject({ state: "failed", failedFrom: "producing" });
    expect(states(t)).toBe("failed");
  });
});

describe("a phase 2 project", () => {
  it("opens at check-in 3 with its diagram format on, no specs, and its earlier slide animation", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-p2-")), "data.db");
    const old = new Database(path);
    const prev = MIGRATIONS.findIndex((m) => m.includes("pause_after_carousel")); // the database just before the formats migration
    for (let i = 0; i < prev; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${prev}`);
    old.prepare("insert into studio_projects (title, model_id, presets, state, animate, created_at, updated_at) values ('old', 1, '[\"carousel-4x5\"]', 'review', 1, 1, 1)").run();
    old.prepare("insert into studio_outputs (project_id, preset, kind, path, created_at) values (1, 'carousel-4x5', 'mp4', '/gone.mp4', 1)").run();
    old.close();
    const db = openDb(path);
    const app = Fastify();
    await app.register(async (a) => studioRoutes(a, { db, config: loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) }) }));
    const p = (await app.inject({ url: "/api/studio/projects/1" })).json();
    expect(p).toMatchObject({ state: "review", formats: { carousel: true, infographic: false, diagram: true }, derivedStale: false, busy: false });
    expect(p.outputs.map((o: any) => [o.kind, o.format])).toEqual([["mp4", "slides"]]);
  });
});

describe("planning the infographic", () => {
  it("writes the infographic spec from the approved slides when the infographic is wanted", async () => {
    const t = await setup(
      {
        write_infographic: [
          (req) => {
            const ids = passageIdsIn(req);
            const pt = (label: string, text: string) => ({ label, text, claims: [{ text, kind: "fact", passageIds: ids }] });
            return [call("write_infographic", { title: "Evals, on one page", points: [pt("Errors", "Errors fell 31%."), pt("Scale", "Across 12,000 runs."), pt("Loops", "Evals ran in a loop.")] })];
          },
        ],
      },
      { formats: { carousel: true, infographic: true, diagram: false } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review" });
    const info = getInfographic(t.db, t.id)!;
    expect(info.title).toBe("Evals, on one page");
    expect(info.points.flatMap((p) => p.claims.map((c) => c.status))).toEqual(["traced", "traced", "traced"]);
    expect(info.credits).toBe("Sources: Paper — A");
  });
});

describe("making the infographic", () => {
  const pt = (ids: number[], label: string, text: string) => ({ label, text, claims: [{ text, kind: "fact", passageIds: ids }] });
  const answer = (title: string, take?: string) => (req: any) => {
    const ids = passageIdsIn(req);
    return [call("write_infographic", { title, points: [pt(ids, "Errors", "Errors fell 31%."), pt(ids, "Scale", "Across 12,000 runs."), pt(ids, "Loops", "Evals ran in a loop.")], ...(take ? { take } : {}) })];
  };
  async function made(queues: Record<string, any[]>, fit: (input: InfographicInput, call: number) => Partial<FitReport> = () => ({})) {
    const t = await setup({ write_infographic: [answer("Evals, on one page")], ...queues }, { presets: ["carousel-4x5", "carousel-3x4"], formats: { carousel: true, infographic: true, diagram: false } });
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    const pages: InfographicInput[] = [];
    t.deps.renderInfographic = async (input) => {
      pages.push({ ...input, info: structuredClone(input.info) });
      mkdirSync(input.outDir, { recursive: true });
      const path = join(input.outDir, `${input.preset}-infographic.png`);
      writeFileSync(path, PNG);
      return { path, fit: { overflow: [], shrunk: [], figureTooSmall: false, contentShare: 0.8, ...fit(input, pages.length) } };
    };
    await t.approve();
    return { ...t, pages };
  }
  const pages = (p: any) => p.outputs.filter((o: any) => o.kind === "infographic").map((o: any) => [o.preset, o.format]);

  it("renders the infographic at each infographic size and stores it", async () => {
    const t = await made({});
    const p = await t.get();
    expect([p.state, p.error]).toEqual(["review", null]);
    expect(pages(p)).toEqual([["carousel-3x4", "infographic"], ["carousel-4x5", "infographic"]]);
    // Report-only: no revision can upload a logo or headshot.
    expect(p.infographic).toMatchObject({ title: "Evals, on one page", issues: ["No logo uploaded", "No headshot uploaded"] });
    const o = p.outputs.find((x: any) => x.kind === "infographic");
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${o.id}` });
    expect(res.headers["content-type"]).toBe("image/png");
    const zip = Object.keys(unzipSync(new Uint8Array((await t.app.inject({ url: `/api/studio/projects/${t.id}/download` })).rawPayload)));
    expect(zip).toEqual(expect.arrayContaining(["carousel-4x5-infographic.png", "carousel-3x4-infographic.png"]));
  });

  it("fixes text that doesn't fit with one revision, then renders again", async () => {
    const t = await made({ write_infographic: [answer("Evals, on one page"), answer("Evals")] }, (_i, k) => (k <= 2 ? { overflow: ["points.0"], shrunk: ["points.0"] } : {}));
    const p = await t.get();
    expect(reqsFor(t.provider, "write_infographic")).toHaveLength(2);
    expect(textOf(reqsFor(t.provider, "write_infographic")[1])).toContain("Text doesn't fit: points.0");
    expect(p.infographic).toMatchObject({ title: "Evals", issues: ["No logo uploaded", "No headshot uploaded"] });
    expect(t.pages).toHaveLength(4);
  });

  it("asks for a take when the points leave room, at any size", async () => {
    const t = await made(
      { write_infographic: [answer("Evals, on one page"), answer("Evals, on one page", "Loops are the whole trick.")] },
      (input) => (input.preset === "carousel-3x4" && !input.info.take ? { contentShare: 0.45 } : {}),
    );
    const p = await t.get();
    expect(textOf(reqsFor(t.provider, "write_infographic")[1])).toContain("Leaves room: add My take");
    expect(p.infographic).toMatchObject({ take: "Loops are the whole trick.", issues: ["No logo uploaded", "No headshot uploaded"] });
  });

  it("redoes the infographic from a comment, and Keep anyway clears a flag", async () => {
    const t = await made({
      write_infographic: [answer("Evals, on one page"), (req: any) => [call("write_infographic", { title: "Evals in 3", points: [pt(passageIdsIn(req), "Errors", "Errors fell 45%."), pt(passageIdsIn(req), "Scale", "Across 12,000 runs."), pt(passageIdsIn(req), "Loops", "Evals ran in a loop.")] })]],
      extract_rules: [[call("extract_rules", { pieceOnly: "Shorter title.", always: [], settings: {} })]],
    });
    const res = await t.post("/infographic/redo", { comment: "Shorter title." });
    expect(res.statusCode).toBe(200);
    expect(res.json().infographic.title).toBe("Evals in 3");
    expect(res.json().infographic.points[0].claims[0]).toMatchObject({ status: "flagged", reason: "Number not in source: 45%" });
    expect(t.pages).toHaveLength(4);
    const kept = await t.post("/infographic/keep", { point: 0, claim: 0 });
    expect(kept.statusCode).toBe(200);
    expect((await t.get()).infographic.points[0].claims[0].status).toBe("kept");
    expect((await t.post("/infographic/keep", { point: 7, claim: 0 })).statusCode).toBe(404);
  });
});

describe("planning the diagrams", () => {
  it("writes diagram specs when the diagram is wanted, and none otherwise", async () => {
    const steps = (ids: number[]) => [
      { nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids },
      { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell across runs.", passageIds: ids },
    ];
    const t = await setup(
      {
        plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "The eval loop", focus: "how evals run" }] })]],
        write_diagram: [(req) => [call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", title: "The eval loop", nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: passageIdsIn(req) }, { id: "r", label: "Errors", kind: "output", passageIds: passageIdsIn(req) }], edges: [{ from: "e", to: "r" }], steps: steps(passageIdsIn(req)) })]],
      },
      { formats: { carousel: true, infographic: false, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    await t.approve();
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.diagrams.map((d: any) => [d.n, d.title, d.sourceImageId, d.issues])).toEqual([[1, "The eval loop", null, []]]);
    expect(p.infographic).toBeNull();
  });
});

describe("making the diagram video", () => {
  const steps = (ids: number[]) => [
    { nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids },
    { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell across runs.", passageIds: ids },
  ];
  const diagram = (title: string, label = "Errors") => (req: any) => [
    call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", title, nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: passageIdsIn(req) }, { id: "r", label, kind: "output", passageIds: passageIdsIn(req) }], edges: [{ from: "e", to: "r" }], steps: steps(passageIdsIn(req)) }),
  ];
  async function made(queues: Record<string, any[]>, presets: string[] = ["carousel-4x5", "carousel-3x4", "shorts-9x16"]) {
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "The eval loop", focus: "how evals run" }] })]], write_diagram: [diagram("The eval loop")], ...queues },
      { presets: presets as any, formats: { carousel: true, infographic: false, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    const videos: { preset: string; gif: boolean; titles: string[] }[] = [];
    const fail = { message: "" };
    t.deps.renderDiagramVideo = async (input) => {
      videos.push({ preset: input.preset, gif: input.gif, titles: input.diagrams.map((d) => d.title) });
      if (fail.message) throw new Error(fail.message);
      mkdirSync(input.outDir, { recursive: true });
      const mp4 = join(input.outDir, `${input.preset}.mp4`);
      writeFileSync(mp4, `mp4 ${videos.length}`);
      const gif = input.gif ? join(input.outDir, `${input.preset}.gif`) : null;
      if (gif) writeFileSync(gif, "GIF89a");
      input.onProgress?.(1);
      return { mp4, gif, gifNote: null, mp3: null, frames: 100 };
    };
    t.deps.renderDiagramStills = async (input) => {
      mkdirSync(input.outDir, { recursive: true });
      return input.diagrams.map((d) => {
        const p = join(input.outDir, `${input.preset}-diagram-${d.n}.png`);
        writeFileSync(p, PNG);
        return p;
      });
    };
    return { ...t, videos, fail };
  }
  const files = (p: any) => p.outputs.filter((o: any) => ["mp4", "gif", "diagram-still"].includes(o.kind)).map((o: any) => [o.preset, o.kind, o.format, o.kind === "diagram-still" ? o.diagramN : o.slideN]);

  it("renders the video at each diagram size, a GIF at the first feed size, and a still per diagram", async () => {
    const t = await made({});
    t.db.prepare("insert into studio_outputs (project_id, preset, kind, format, path, created_at) values (?, 'carousel-4x5', 'mp4', 'slides', '/old-slides.mp4', 1)").run(t.id);
    await t.approve();
    const p = await t.get();
    expect([p.state, p.error]).toEqual(["review", null]);
    expect(t.videos).toEqual([
      { preset: "carousel-4x5", gif: true, titles: ["The eval loop"] },
      { preset: "carousel-3x4", gif: false, titles: ["The eval loop"] },
      { preset: "shorts-9x16", gif: false, titles: ["The eval loop"] },
    ]);
    expect(files(p)).toEqual([
      ["carousel-3x4", "mp4", "diagram", null],
      ["carousel-4x5", "diagram-still", "diagram", 1],
      ["carousel-4x5", "gif", "diagram", null],
      ["carousel-4x5", "mp4", "diagram", null],
      ["shorts-9x16", "mp4", "diagram", null],
    ]);
    const mp4 = p.outputs.find((o: any) => o.kind === "mp4" && o.preset === "shorts-9x16");
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${mp4.id}`, headers: { range: "bytes=0-2" } });
    expect([res.statusCode, res.headers["content-type"], res.body]).toEqual([206, "video/mp4", "mp4"]);
    expect(p.diagrams[0].issues).toEqual([]);
  });

  it("makes the GIF only at the feed size, never at 9:16", async () => {
    const t = await made({}, ["carousel-4x5", "shorts-9x16"]);
    await t.approve();
    expect(t.videos.map((v) => [v.preset, v.gif])).toEqual([["carousel-4x5", true], ["shorts-9x16", false]]);
  });

  it("fixes what the visual check finds with one revision", async () => {
    const t = await made({
      review_diagrams: [[call("review_diagrams", { problems: [{ n: 1, issue: "The arrow points the wrong way." }] })], [call("review_diagrams", { problems: [] })]],
      write_diagram: [diagram("The eval loop"), diagram("The eval loop, fixed")],
    });
    await t.approve();
    const p = await t.get();
    expect(reqsFor(t.provider, "write_diagram")).toHaveLength(2);
    expect(textOf(reqsFor(t.provider, "write_diagram")[1])).toContain("The arrow points the wrong way.");
    expect(p.diagrams[0]).toMatchObject({ title: "The eval loop, fixed", issues: [] });
    expect(t.videos[0].titles).toEqual(["The eval loop, fixed"]);
  });

  it("shows a redrawn box that still isn't in the sources after two fix rounds", async () => {
    const t = await made({ write_diagram: [diagram("The eval loop", "Planner module")] });
    await t.approve();
    const p = await t.get();
    expect(reqsFor(t.provider, "write_diagram")).toHaveLength(3);
    expect(p.diagrams[0].issues).toEqual(["Not in the figure or text: Planner module"]);
    expect(p.state).toBe("review");
  });

  it("redoes one diagram from a comment, then makes the video again in the background", async () => {
    const t = await made({
      write_diagram: [diagram("The eval loop"), diagram("Evals, simpler")],
      extract_rules: [[call("extract_rules", { pieceOnly: "Simpler.", always: [], settings: {} })]],
    });
    await t.approve();
    const res = await t.post("/diagrams/1/redo", { comment: "Simpler." });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ busy: true, diagrams: [{ title: "Evals, simpler" }] });
    await whenIdle(t.id);
    const p = await t.get();
    expect(p).toMatchObject({ state: "review", progress: null, busy: false });
    expect(t.videos.at(-1)!.titles).toEqual(["Evals, simpler"]);
    const mp4 = p.outputs.find((o: any) => o.kind === "mp4" && o.preset === "carousel-4x5");
    expect((await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${mp4.id}` })).body).toBe("mp4 4");
    expect((await t.post("/diagrams/9/redo", { comment: "x" })).statusCode).toBe(404);
  });

  it("a video that fails after a redo says so and keeps the diagrams", async () => {
    const t = await made({ extract_rules: [[call("extract_rules", { pieceOnly: "Simpler.", always: [], settings: {} })]] });
    await t.approve();
    t.fail.message = "Chrome crashed";
    await t.post("/diagrams/1/redo", { comment: "Simpler." });
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review", progress: "Video failed: Chrome crashed" });
  });

  it("Keep anyway on a step caption", async () => {
    const t = await made({});
    await t.approve();
    expect((await t.post("/diagrams/1/steps/0/keep")).statusCode).toBe(200);
    expect((await t.get()).diagrams[0].steps[0].claim.status).toBe("kept");
    expect((await t.post("/diagrams/1/steps/5/keep")).statusCode).toBe(404);
  });
});

describe("what the visual checks are told", () => {
  it("tints of the brand colors and photos are fine, and writing rules aren't judged on diagrams", async () => {
    const t = await setup(
      {
        write_infographic: [(req) => [call("write_infographic", { title: "T", points: ["A", "B", "C"].map((l) => ({ label: l, text: "Evals ran in a loop.", claims: [{ text: "Evals ran in a loop", kind: "fact", passageIds: passageIdsIn(req) }] })) })]],
        plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "Loop", focus: "f" }] })]],
        write_diagram: [(req) => [call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", title: "Loop", nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: passageIdsIn(req) }, { id: "r", label: "Errors", kind: "output", passageIds: passageIdsIn(req) }], edges: [{ from: "e", to: "r" }], steps: [{ nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: passageIdsIn(req) }, { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell.", passageIds: passageIdsIn(req) }] })]],
      },
      { formats: { carousel: true, infographic: true, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    const png = async (input: any) => {
      mkdirSync(input.outDir, { recursive: true });
      const path = join(input.outDir, `${input.preset}-x.png`);
      writeFileSync(path, PNG);
      return path;
    };
    t.deps.renderInfographic = async (input) => ({ path: await png(input), fit: { overflow: [], shrunk: [], figureTooSmall: false, contentShare: 0.8 } });
    t.deps.renderDiagramStills = async (input) => [await png(input)];
    t.deps.renderDiagramVideo = async (input) => ({ mp4: await png(input), gif: null, gifNote: null, mp3: null, frames: 1 });
    await t.approve();
    for (const tool of ["review_slides", "review_infographic", "review_diagrams"]) {
      const sys = reqsFor(t.provider, tool)[0]?.system ?? "";
      expect(sys, tool).toContain("Tints of the brand colors");
      expect(sys, tool).toContain("photos");
    }
    expect(reqsFor(t.provider, "review_diagrams")[0].system).toContain("Rules about the carousel's wording don't apply to diagrams; rules about animations do");
  });
});

describe("final review fixes", () => {
  it("retrying a failed re-render re-makes from the plans instead of planning again", async () => {
    const t = await setup({}, { pauseAfterCarousel: false });
    await t.approve();
    t.stub.fail.message = "Chrome crashed";
    await t.post("/rerender");
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "rendering" });
    t.stub.fail.message = "";
    await t.post("/retry");
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.formats.derives).toHaveLength(1);
    expect(t.formats.produces).toBe(2);
  });

  it("retrying after a failed render of the formats doesn't plan them again", async () => {
    const t = await setup({});
    t.formats.fail.produce = "Chrome crashed";
    await t.approve();
    t.formats.fail.produce = "";
    await t.post("/retry");
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(t.formats.derives).toHaveLength(1);
    expect(t.formats.produces).toBe(2);
  });

  it("Make infographic and diagrams refuses sizes that can't hold them", async () => {
    const t = await setup({}, { presets: ["square"], formats: { carousel: true, infographic: false, diagram: false } });
    await t.approve();
    const res = await t.post("/derive");
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("Infographic needs a size that serves it.");
    expect(t.formats.derives).toHaveLength(0);
  });

  it("checks density at every video size, not just the first ticked", async () => {
    const tall = (req: any) => {
      const ids = passageIdsIn(req);
      const nodes = Array.from({ length: 9 }, (_, i) => ({ id: `s${i}`, label: `Step ${i} of the long pipeline`, kind: "process", passageIds: ids }));
      return [call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", title: "Tall", nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })), steps: [{ nodeIds: nodes.slice(0, 5).map((n) => n.id), edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids }, { nodeIds: nodes.slice(5).map((n) => n.id), edgeIds: [], caption: "Errors fell.", passageIds: ids }] })];
    };
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "Tall", focus: "f" }] })]], write_diagram: [tall] },
      { presets: ["shorts-9x16", "carousel-4x5"], formats: { carousel: true, infographic: false, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    const png = (input: any) => {
      mkdirSync(input.outDir, { recursive: true });
      const p = join(input.outDir, `${input.preset}-x.png`);
      writeFileSync(p, PNG);
      return p;
    };
    t.deps.renderDiagramStills = async (input) => input.diagrams.map(() => png(input));
    t.deps.renderDiagramVideo = async (input) => ({ mp4: png(input), gif: null, gifNote: null, mp3: null, frames: 1 });
    await t.approve();
    expect((await t.get()).diagrams[0].issues).toContain("Diagram too dense at 4:5 · Instagram, LinkedIn");
    expect(reqsFor(t.provider, "write_diagram").length).toBeGreaterThan(1);
  });

  it("on boot, a video cut off after a redo says it failed", async () => {
    const t = await setup({});
    await t.approve();
    t.db.prepare("update studio_projects set progress = 'Making the video (40%)' where id = ?").run(t.id);
    recoverStudio(t.db);
    expect(await t.get()).toMatchObject({ state: "review", progress: "Video failed: Agent Hub stopped while making the video." });
  });
});

describe("the main carousel's build-up", () => {
  const pdfPages = async (t: any, preset = "carousel-4x5") => {
    const pdf = (await t.get()).outputs.find((o: any) => o.kind === "pdf" && o.format === "carousel" && o.preset === preset);
    const res = await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${pdf.id}` });
    return (await PDFDocument.load(res.rawPayload)).getPageCount();
  };
  const states = (t: any) => {
    const seen: string[] = [];
    const inner = t.deps.produce;
    t.deps.produce = async (...a: any[]) => {
      seen.push(getProject(t.db, t.id)!.state);
      return inner(...a);
    };
    return seen;
  };

  it("plans diagrams before the carousel renders, and builds the strongest one up inside it", async () => {
    const t = await setup({});
    const seen = states(t);
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review" });
    expect(seen).toEqual(["producing"]);
    expect(t.formats.derives).toHaveLength(1);
    expect(t.formats.decks).toEqual([{ n: 1, preset: "carousel-4x5" }]);
    // 4 script slides + 2 build-up slides.
    expect(await pdfPages(t)).toBe(6);
    const strip = (await t.app.inject({ url: `/api/studio/projects/${t.id}/carousel/carousel-4x5` })).json();
    expect(strip.map((x: any) => x.kind === "slide" ? `s${x.n}` : `d${x.diagram}.${x.step}`)).toEqual(["s1", "s2", "d1.1", "d1.2", "s3", "s4"]);
  });

  it("puts the build-up before the closing slide when its place is the closing slide or missing", async () => {
    for (const placeAfter of [4, 9, null]) {
      const t = await setup({});
      t.formats.placeAfter = placeAfter;
      await t.approve();
      const strip = (await t.app.inject({ url: `/api/studio/projects/${t.id}/carousel/carousel-4x5` })).json();
      expect(strip.map((x: any) => x.kind === "slide" ? `s${x.n}` : `d${x.step}`), String(placeAfter)).toEqual(["s1", "s2", "s3", "d1", "d2", "s4"]);
    }
  });

  it("pauses after the carousel with its build-up already in it", async () => {
    const t = await setup({}, { pauseAfterCarousel: true });
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "carousel" });
    expect(t.formats.decks).toHaveLength(1);
    expect(await pdfPages(t)).toBe(6);
  });

  it("a slide redo keeps the build-up in place and marks the diagrams out of date", async () => {
    const t = await setup({ extract_rules: [[call("extract_rules", { pieceOnly: "Punchier.", always: [], settings: {} })]], revise_slides: [revise(3, "Loops win.")] });
    await t.approve();
    await t.post("/slides/3/redo", { comment: "Punchier." });
    expect((await t.get()).derivedStale).toBe(true);
    expect(await pdfPages(t)).toBe(6);
  });
});

describe("diagram posts and a video per diagram", () => {
  const diagramCall = (title: string) => (req: any) => {
    const ids = passageIdsIn(req);
    return [call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", answerPassageIds: ids, title, nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: ids }, { id: "r", label: "Errors", kind: "output", passageIds: ids }], edges: [{ from: "e", to: "r" }], steps: [{ nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids }, { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell.", passageIds: ids }] })];
  };
  async function made(opts: { diagrams: number; pause?: boolean; queues?: Record<string, any[]> }) {
    const plans = Array.from({ length: opts.diagrams }, (_, i) => ({ title: `D${i + 1}`, focus: "f", afterSlide: 2 }));
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: plans })]], write_diagram: [diagramCall("D")], ...opts.queues },
      { presets: ["carousel-4x5", "carousel-3x4", "shorts-9x16"], formats: { carousel: true, infographic: false, diagram: true }, pauseAfterCarousel: opts.pause },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    const videos: string[] = [];
    t.deps.renderDiagramVideo = async (input) => {
      mkdirSync(input.outDir, { recursive: true });
      videos.push(`${input.name}:${input.diagrams.map((d) => d.n).join(",")}${input.gif ? "+gif" : ""}`);
      const mp4 = join(input.outDir, `${input.name}.mp4`);
      writeFileSync(mp4, "mp4");
      const gif = input.gif ? join(input.outDir, `${input.name}.gif`) : null;
      if (gif) writeFileSync(gif, "GIF89a");
      return { mp4, gif, gifNote: null, mp3: null, frames: 1 };
    };
    return { ...t, videos };
  }
  const rows = (p: any, kind: string) => p.outputs.filter((o: any) => o.kind === kind).map((o: any) => `${o.preset}#${o.diagramN}`).sort();

  it("makes every diagram's post, and a video per diagram at each video size, with a GIF per diagram", async () => {
    const t = await made({ diagrams: 2 });
    await t.approve();
    const p = await t.get();
    expect([p.state, p.error]).toEqual(["review", null]);
    expect(t.formats.decks).toEqual([
      { n: 1, preset: "carousel-4x5" }, { n: 1, preset: "carousel-3x4" },
      { n: 2, preset: "carousel-4x5" }, { n: 2, preset: "carousel-3x4" },
    ]);
    expect(p.outputs.filter((o: any) => o.kind === "pdf" && o.format === "diagram").map((o: any) => `${o.preset}#${o.diagramN}`).sort()).toEqual(["carousel-3x4#1", "carousel-3x4#2", "carousel-4x5#1", "carousel-4x5#2"]);
    expect(t.videos).toEqual([
      "carousel-4x5-diagram-1:1+gif", "carousel-3x4-diagram-1:1", "shorts-9x16-diagram-1:1",
      "carousel-4x5-diagram-2:2+gif", "carousel-3x4-diagram-2:2", "shorts-9x16-diagram-2:2",
    ]);
    expect(rows(p, "mp4")).toEqual(["carousel-3x4#1", "carousel-3x4#2", "carousel-4x5#1", "carousel-4x5#2", "shorts-9x16#1", "shorts-9x16#2"]);
    expect(rows(p, "gif")).toEqual(["carousel-4x5#1", "carousel-4x5#2"]);
    expect(rows(p, "diagram-slide")).toHaveLength(2 * 2 * 4);
  });

  it("Continue's comment revises only what isn't in the carousel yet", async () => {
    const t = await made({
      diagrams: 2,
      pause: true,
      queues: { extract_rules: [[call("extract_rules", { pieceOnly: "Make it simpler.", always: [], settings: {} })]], write_diagram: [diagramCall("D"), diagramCall("D"), diagramCall("D2 simpler")] },
    });
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "carousel" });
    const before = reqsFor(t.provider, "write_diagram").length;
    await t.post("/continue", { comment: "Make it simpler." });
    await whenIdle(t.id);
    const p = await t.get();
    expect(p.state).toBe("review");
    const revisions = reqsFor(t.provider, "write_diagram").slice(before);
    expect(revisions).toHaveLength(1);
    expect(textOf(revisions[0])).toContain("Make it simpler.");
    expect(p.diagrams.map((d: any) => d.title)).toEqual(["D", "D2 simpler"]);
  });

  it("redoing diagram 2 re-makes only its post and videos; redoing diagram 1 also rebuilds the carousel PDF", async () => {
    const t = await made({ diagrams: 2, queues: { extract_rules: [[call("extract_rules", { pieceOnly: "Simpler.", always: [], settings: {} })]], write_diagram: [diagramCall("D"), diagramCall("D"), diagramCall("D2b"), diagramCall("D1b")] } });
    await t.approve();
    const decks = t.formats.decks.length;
    const vids = t.videos.length;
    const pdfAt = async () => (await t.get()).outputs.find((o: any) => o.kind === "pdf" && o.format === "carousel" && o.preset === "carousel-4x5").createdAt;
    const pdf0 = await pdfAt();
    expect((await t.post("/diagrams/2/redo", { comment: "Simpler." })).statusCode).toBe(200);
    await whenIdle(t.id);
    expect(t.formats.decks.slice(decks).map((d) => d.n)).toEqual([2, 2]);
    expect(t.videos.slice(vids).every((v) => v.includes("-diagram-2:"))).toBe(true);
    expect(await pdfAt()).toBe(pdf0);
    await new Promise((r) => setTimeout(r, 5));
    expect((await t.post("/diagrams/1/redo", { comment: "Simpler." })).statusCode).toBe(200);
    await whenIdle(t.id);
    expect(await pdfAt()).toBeGreaterThan(pdf0);
    expect((await t.get()).outputs.filter((o: any) => o.kind === "mp4")).toHaveLength(6);
  });

  it("keeps a flagged answer, and downloads every post in its own folder", async () => {
    const t = await made({ diagrams: 2 });
    await t.approve();
    expect((await t.post("/diagrams/2/answer/keep")).statusCode).toBe(200);
    expect((await t.get()).diagrams[1].answerClaim.status).toBe("kept");
    expect((await t.post("/diagrams/7/answer/keep")).statusCode).toBe(404);
    const zip = Object.keys(unzipSync(new Uint8Array((await t.app.inject({ url: `/api/studio/projects/${t.id}/download` })).rawPayload))).sort();
    expect(zip).toEqual(expect.arrayContaining(["carousel-4x5/01.png", "carousel-4x5/06.png", "carousel-4x5.pdf", "diagram-2/carousel-4x5/01.png", "diagram-2/carousel-4x5/04.png", "diagram-2/carousel-4x5.pdf", "diagram-2/shorts-9x16.mp4", "diagram-1/carousel-4x5.gif"]));
    expect(zip).not.toContain("carousel-4x5/07.png");
  });

  it("Continue with one diagram revises nothing but the infographic", async () => {
    const t = await made({ diagrams: 1, pause: true, queues: { extract_rules: [[call("extract_rules", { pieceOnly: "Simpler.", always: [], settings: {} })]] } });
    await t.approve();
    const before = reqsFor(t.provider, "write_diagram").length;
    expect((await t.post("/continue", { comment: "Simpler." })).statusCode).toBe(200);
    await whenIdle(t.id);
    expect((await t.get()).state).toBe("review");
    expect(reqsFor(t.provider, "write_diagram")).toHaveLength(before);
  });
});

describe("diagram carousels: final review fixes", () => {
  it("retrying after planning failed on the first run still makes the carousel, and honours the pause", async () => {
    const t = await setup({}, { pauseAfterCarousel: true });
    t.formats.fail.derive = "Model overloaded";
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "deriving" });
    t.formats.fail.derive = "";
    await t.post("/retry");
    await whenIdle(t.id);
    const p = await t.get();
    expect(p.state).toBe("carousel");
    expect(p.outputs.filter((o: any) => o.kind === "png" && o.format === "carousel")).toHaveLength(4);
  });

  it("retrying after the carousel failed on the first run is a first run, not a re-render", async () => {
    const t = await setup({}, { pauseAfterCarousel: true });
    t.stub.fail.message = "Font failed to load";
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "rendering" });
    t.stub.fail.message = "";
    await t.post("/retry");
    await whenIdle(t.id);
    expect((await t.get()).state).toBe("carousel");
  });

  it("the build-up follows its slide's content when a redo splits an earlier slide", async () => {
    const t = await setup({
      extract_rules: [[call("extract_rules", { pieceOnly: "Split it.", always: [], settings: {} })]],
      revise_slides: [(req) => {
        const s = withN(raw(passageIdsIn(req)));
        // Slide 1 (the cover) stays; slide 2 is split in two; the rest follow one place later.
        return [call("revise_slides", { slides: [s[0], { ...s[1], n: 2 }, { ...s[1], n: undefined, slots: { heading: "More errors", body: "Errors fell 31% across 12,000 runs." } }, s[2], s[3]] })];
      }],
    });
    t.formats.placeAfter = 3; // after "Loops"
    await t.approve();
    await t.post("/slides/2/redo", { comment: "Split it." });
    expect((await t.get()).diagrams[0].placeAfter).toBe(4);
    const strip = (await t.app.inject({ url: `/api/studio/projects/${t.id}/carousel/carousel-4x5` })).json();
    expect(strip.map((x: any) => (x.kind === "slide" ? `s${x.n}` : "d"))).toEqual(["s1", "s2", "s3", "s4", "d", "d", "s5"]);
  });

  it("redoing the very slide the build-up follows keeps the build-up after it", async () => {
    const t = await setup({ extract_rules: [[call("extract_rules", { pieceOnly: "Punchier.", always: [], settings: {} })]], revise_slides: [revise(3, "Loops win.")] });
    t.formats.placeAfter = 3;
    await t.approve();
    await t.post("/slides/3/redo", { comment: "Punchier." });
    expect((await t.get()).diagrams[0].placeAfter).toBe(3);
  });

  it("retrying after Continue's revision failed applies the comment again", async () => {
    const good = (req: any) => {
      const ids = passageIdsIn(req);
      return [call("write_diagram", { hook: "Evals matter.", answer: "Evals ran in a loop.", answerPassageIds: ids, title: "D2 simpler", nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: ids }, { id: "r", label: "Errors", kind: "output", passageIds: ids }], edges: [{ from: "e", to: "r" }], steps: [{ nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids }, { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell.", passageIds: ids }] })];
    };
    // The first revision (and its one retry) is unusable; the retry of the step gets a good one.
    // Planned with the script (a good answer), then Continue's revision gets two unusable answers, then the retry a good one.
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "Loop", focus: "f", afterSlide: 2 }] })]], extract_rules: [[call("extract_rules", { pieceOnly: "Simpler.", always: [], settings: {} })]], write_diagram: [good, [call("write_diagram", {})], [call("write_diagram", {})], good] },
      { pauseAfterCarousel: true },
    );
    await t.approve();
    const d1 = (await t.get()).diagrams[0];
    saveDiagrams(t.db, t.id, [d1, { ...d1, n: 2, title: "D2", placeAfter: null }]);
    await t.post("/continue", { comment: "Simpler." });
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "failed", failedFrom: "producing" });
    await t.post("/retry");
    await whenIdle(t.id);
    const p = await t.get();
    expect(p.state).toBe("review");
    expect(p.diagrams[1].title).toBe("D2 simpler");
    expect(textOf(reqsFor(t.provider, "write_diagram").at(-1)!)).toContain("Simpler.");
  });

  it("the carousel takes the build-up's steps from the files, not a newer plan", async () => {
    const t = await setup({});
    await t.approve();
    const d = (await t.get()).diagrams[0];
    saveDiagrams(t.db, t.id, [{ ...d, steps: [...d.steps, d.steps[0], d.steps[0]] }]);
    const strip = (await t.app.inject({ url: `/api/studio/projects/${t.id}/carousel/carousel-4x5` })).json();
    expect(strip.filter((x: any) => x.kind === "diagram")).toHaveLength(2);
  });
});

describe("narration at the Script check-in", () => {
  const narrated = (title: string) => (req: any) => {
    const ids = passageIdsIn(req);
    return [call("write_diagram", {
      title, hook: "Evals matter.", answer: "Evals ran in a loop.", answerPassageIds: ids, intro: "Why do evals matter? Here is the loop.", outro: "That loop is the whole trick.",
      nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: ids }, { id: "r", label: "Errors", kind: "output", passageIds: ids }], edges: [{ from: "e", to: "r" }],
      steps: [{ nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids, narration: "We ran the evals in a loop." }, { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell.", passageIds: ids, narration: "And the errors fell." }],
    })];
  };
  async function atScript(extra: Record<string, any[]> = {}) {
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "Loop", focus: "f", afterSlide: 2 }] })]], write_diagram: [narrated("Loop")], ...extra },
      { formats: { carousel: true, infographic: false, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.planDiagrams;
    delete t.deps.produce;
    return t;
  }

  it("plans the diagrams and their narration with the script, and Approve doesn't plan them again", async () => {
    const t = await atScript();
    const p = await t.get();
    expect(p.state).toBe("script");
    expect(p.diagrams.map((d: any) => [d.title, d.narration.intro, d.narration.steps])).toEqual([["Loop", "Why do evals matter? Here is the loop.", ["We ran the evals in a loop.", "And the errors fell."]]]);
    const plans = reqsFor(t.provider, "plan_diagrams").length;
    await t.approve();
    const after = await t.get();
    expect([after.state, after.error]).toEqual(["review", null]);
    expect(reqsFor(t.provider, "plan_diagrams")).toHaveLength(plans);
  });

  it("edits a narration line by hand and keeps it marked as Yujian's", async () => {
    const t = await atScript();
    const res = await t.app.inject({ method: "PUT", url: `/api/studio/projects/${t.id}/diagrams/1/narration`, payload: { steps: ["I ran the evals in a loop, every night.", "And the errors fell."] } });
    expect(res.statusCode).toBe(200);
    const d = (await t.get()).diagrams[0];
    expect(d.narration.steps[0]).toBe("I ran the evals in a loop, every night.");
    expect(d.narration.edited).toEqual([false, true, false, false]);
    expect((await t.app.inject({ method: "PUT", url: `/api/studio/projects/${t.id}/diagrams/1/narration`, payload: { steps: ["only one"] } })).statusCode).toBe(400);
  });

  it("a script change marks the diagrams out of date; re-planning plans them again", async () => {
    const t = await atScript({ write_diagram: [narrated("Loop"), narrated("Loop, again")] });
    const slides = (await t.get()).slides;
    const edit = await t.app.inject({ method: "PUT", url: `/api/studio/projects/${t.id}/slides`, payload: { slides: slides.map((s: any) => ({ ...s, n: s.n })) } });
    expect(edit.statusCode).toBe(200);
    expect((await t.get()).derivedStale).toBe(true);
    expect((await t.post("/diagrams/plan")).statusCode).toBe(200);
    await whenIdle(t.id);
    const p = await t.get();
    expect(p).toMatchObject({ state: "script", derivedStale: false });
    expect(p.diagrams[0].title).toBe("Loop, again");
  });
});

describe("voicing the diagram videos", () => {
  const narrated = (title: string, line2 = "And the errors fell.") => (req: any) => {
    const ids = passageIdsIn(req);
    return [call("write_diagram", {
      title, hook: "Evals matter.", answer: "Evals ran in a loop.", answerPassageIds: ids, intro: "Why do evals matter?", outro: "That loop is the trick.",
      nodes: [{ id: "e", label: "Evals", kind: "process", passageIds: ids }, { id: "r", label: "Errors", kind: "output", passageIds: ids }], edges: [{ from: "e", to: "r" }],
      steps: [{ nodeIds: ["e"], edgeIds: [], caption: "Evals ran in a loop.", passageIds: ids, narration: "We ran the evals in a loop." }, { nodeIds: ["r"], edgeIds: [0], caption: "Errors fell.", passageIds: ids, narration: line2 }],
    })];
  };
  async function voiced(extra: Record<string, any[]> = {}) {
    const t = await setup(
      { plan_diagrams: [[call("plan_diagrams", { diagrams: [{ title: "Loop", focus: "f", afterSlide: 2 }] })]], write_diagram: [narrated("Loop")], ...extra },
      { presets: ["carousel-4x5", "shorts-9x16"], formats: { carousel: true, infographic: false, diagram: true } },
    );
    delete t.deps.derive;
    delete t.deps.produce;
    return t;
  }

  it("voices the reviewed narration on Approve and narrates every video, with an MP3 per diagram", async () => {
    const t = await voiced();
    expect(t.formats.voiced).toEqual([]); // nothing is voiced before Approve
    await t.approve();
    const p = await t.get();
    expect([p.state, p.error]).toEqual(["review", null]);
    expect(t.formats.voiced).toEqual(["Why do evals matter?", "We ran the evals in a loop.", "And the errors fell.", "That loop is the trick."]);
    expect(t.formats.videos.map((v) => [v.name, v.voiced])).toEqual([["carousel-4x5-diagram-1", [4]], ["shorts-9x16-diagram-1", [4]]]);
    expect(p.outputs.filter((o: any) => o.kind === "mp3").map((o: any) => [o.preset, o.diagramN])).toEqual([["carousel-4x5", 1]]);
    expect(p.voiceChars).toBe(20 + 27 + 20 + 23);
    expect((await t.app.inject({ url: `/api/studio/projects/${t.id}/outputs/${p.outputs.find((o: any) => o.kind === "mp3").id}` })).headers["content-type"]).toBe("audio/mpeg");
  });

  it("an edited line is what gets voiced", async () => {
    const t = await voiced();
    await t.app.inject({ method: "PUT", url: `/api/studio/projects/${t.id}/diagrams/1/narration`, payload: { outro: "So I keep that loop running every night." } });
    await t.approve();
    expect(t.formats.voiced.at(-1)).toBe("So I keep that loop running every night.");
  });

  it("stays silent with voicing off, and says so on the diagram", async () => {
    const t = await voiced();
    saveBrand(t.db, { settings: { voice: { enabled: false } } });
    await t.approve();
    const p = await t.get();
    expect(t.formats.voiced).toEqual([]);
    expect(p.diagrams[0].issues).toContain("Voiceover skipped: voicing is off in the style guide");
    expect(p.outputs.filter((o: any) => o.kind === "mp3")).toEqual([]);
  });

  it("a diagram redo voices only its lines that changed", async () => {
    const t = await voiced({
      write_diagram: [narrated("Loop"), narrated("Loop", "And the errors fell, a lot.")],
      extract_rules: [[call("extract_rules", { pieceOnly: "Stronger close.", always: [], settings: {} })]],
    });
    await t.approve();
    const before = t.formats.voiced.length;
    await t.post("/diagrams/1/redo", { comment: "Stronger close." });
    await whenIdle(t.id);
    expect(t.formats.voiced.slice(before)).toEqual(["And the errors fell, a lot."]);
  });
});

describe("voiceover: review fixes", () => {
  it("a diagram planning failure at the Script stage keeps the script and says what happened", async () => {
    const t = await setup({ plan_diagrams: [[call("plan_diagrams", {})]] }, { formats: { carousel: true, infographic: false, diagram: true } });
    const p = await t.get();
    expect(p.state).toBe("script");
    expect(p.slides).toHaveLength(4);
    expect(p.diagrams).toEqual([]);
    expect(p.progress).toMatch(/^Planning the diagrams failed: /);
  });

  it("a failed re-plan at check-in 2 is reported, and a good one clears only its own message", async () => {
    const t = await setup({ plan_diagrams: [[call("plan_diagrams", {})]] }, { formats: { carousel: true, infographic: false, diagram: true } });
    t.db.prepare("update studio_projects set progress = 'Previews failed: x' where id = ?").run(t.id);
    await t.post("/diagrams/plan");
    await whenIdle(t.id);
    expect((await t.get()).progress).toMatch(/^Planning the diagrams failed: /);
  });
});
