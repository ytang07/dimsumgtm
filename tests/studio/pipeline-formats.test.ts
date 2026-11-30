import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { openDb } from "../../server/db/client";
import { MIGRATIONS } from "../../server/db/schema";
import { getInfographic, getProject, recoverStudio, setState } from "../../studio/create/projects";
import { whenIdle } from "../../studio/create/runner";
import { studioRoutes } from "../../studio/routes";
import { call } from "../helpers/scripted-provider";
import { passageIdsIn, revise, setup } from "./helpers";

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
    expect(t.formats.derives).toEqual([]);
    expect((await t.post("/derive")).statusCode).toBe(409);
    const res = await t.post("/continue", { comment: "Focus the diagram on the loop." });
    expect(res.statusCode).toBe(200);
    await whenIdle(t.id);
    expect(await t.get()).toMatchObject({ state: "review", diagramNote: "Focus the diagram on the loop." });
    expect(t.formats.derives).toEqual([{ n: 4, note: "Focus the diagram on the loop." }]);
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
    expect(t.formats.derives).toHaveLength(2);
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
    const prev = MIGRATIONS.length - 1;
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
    await t.approve();
    expect(await t.get()).toMatchObject({ state: "review" });
    const info = getInfographic(t.db, t.id)!;
    expect(info.title).toBe("Evals, on one page");
    expect(info.points.flatMap((p) => p.claims.map((c) => c.status))).toEqual(["traced", "traced", "traced"]);
    expect(info.credits).toBe("Sources: Paper — A");
  });
});
