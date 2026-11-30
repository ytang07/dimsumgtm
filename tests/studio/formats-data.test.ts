import { postFields } from "../helpers/diagram";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openDb } from "../../server/db/client";
import { MIGRATIONS } from "../../server/db/schema";
import { createModel } from "../../server/providers/registry";
import { createProject, getDiagrams, getInfographic, getOutputs, getProject, saveDiagrams, saveInfographic, setStale } from "../../studio/create/projects";
import { PRESETS, presetsFor } from "../../studio/create/presets";
import { createSource, storeRead } from "../../studio/library/store";
import { getBrand } from "../../studio/style/store";
import type { Diagram, Infographic } from "../../studio/types";
import { tempDb } from "../helpers/db";

function readySource(db: any) {
  const { source } = createSource(db, "blog", "https://me.example/post");
  storeRead(db, mkdtempSync(join(tmpdir(), "src-")), source.id, { kind: "blog", origin: source.origin, title: "Post", authors: [], publishedAt: null, paragraphs: [{ section: null, text: "Hello world ".repeat(30) }], images: [] }, true);
  return source.id;
}

describe("formats migration on a phase 2 database", () => {
  it("maps animate to the diagram format, tags old animation rows, and moves the old default presets", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-fmt-")), "data.db");
    const old = new Database(path);
    old.pragma("foreign_keys = ON");
    const prev = MIGRATIONS.findIndex((m) => m.includes("pause_after_carousel")); // the database just before the formats migration
    for (let i = 0; i < prev; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${prev}`);
    old.prepare("insert into studio_projects (title, model_id, presets, state, animate, created_at, updated_at) values ('p', 1, '[\"carousel-4x5\"]', 'review', 1, 1, 1)").run();
    old.prepare("insert into studio_projects (title, model_id, presets, state, animate, created_at, updated_at) values ('q', 1, '[\"square\"]', 'review', 0, 1, 1)").run();
    for (const [kind, n] of [["png", 1], ["pdf", null], ["mp4", null], ["gif", null], ["preview", 1]] as const)
      old.prepare("insert into studio_outputs (project_id, preset, kind, slide_n, path, created_at) values (1, 'carousel-4x5', ?, ?, ?, 1)").run(kind, n, `/x.${kind}`);
    old.prepare(`insert into studio_brand (user_id, kit, settings) values ('local', '{}', '{"defaultPresets":["carousel-4x5"],"maxWordsPerSlide":30}')`).run();
    old.close();

    const db = openDb(path);
    expect(getProject(db, 1)).toMatchObject({ formats: { carousel: true, infographic: false, diagram: true }, pauseAfterCarousel: false, derivedStale: false, diagramNote: null });
    expect(getProject(db, 2)!.formats).toEqual({ carousel: true, infographic: false, diagram: false });
    expect(getOutputs(db, 1).map((o) => [o.kind, o.format])).toEqual(
      expect.arrayContaining([["png", "carousel"], ["pdf", "carousel"], ["mp4", "slides"], ["gif", "slides"], ["preview", null]]),
    );
    expect(getBrand(db).settings.defaultPresets).toEqual(["carousel-4x5", "carousel-3x4", "shorts-9x16"]);
    expect(getBrand(db).settings.maxWordsPerSlide).toBe(30);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });

  it("leaves a default preset choice other than the old default alone", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-fmt-")), "data.db");
    const old = new Database(path);
    const prev = MIGRATIONS.findIndex((m) => m.includes("pause_after_carousel")); // the database just before the formats migration
    for (let i = 0; i < prev; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${prev}`);
    old.prepare(`insert into studio_brand (user_id, kit, settings) values ('local', '{}', '{"defaultPresets":["square"]}')`).run();
    old.close();
    expect(getBrand(openDb(path)).settings.defaultPresets).toEqual(["square"]);
  });
});

describe("presets and formats", () => {
  it("knows which presets serve which format", () => {
    expect(PRESETS["carousel-3x4"]).toMatchObject({ width: 1080, height: 1440, pdf: true });
    expect(PRESETS["shorts-9x16"]).toMatchObject({ width: 1080, height: 1920, pdf: false, formats: ["diagram"] });
    expect(PRESETS["carousel-4x5"].label).toBe("4:5 · Instagram, LinkedIn");
    expect(presetsFor(["carousel-4x5", "shorts-9x16", "square"], "diagram")).toEqual(["carousel-4x5", "shorts-9x16"]);
    expect(presetsFor(["carousel-4x5", "shorts-9x16", "square"], "carousel")).toEqual(["carousel-4x5", "square"]);
  });

  it("creates projects with all three formats by default, and refuses impossible picks", () => {
    const db = tempDb();
    const model = createModel(db, { name: "M", provider: "anthropic", model: "m" });
    const src = readySource(db);
    const p = createProject(db, { sourceIds: [src], modelId: model.id });
    expect(p).toMatchObject({ formats: { carousel: true, infographic: true, diagram: true }, pauseAfterCarousel: false, presets: ["carousel-4x5", "carousel-3x4", "shorts-9x16"] });
    expect(createProject(db, { sourceIds: [src], modelId: model.id, formats: { infographic: false }, pauseAfterCarousel: true })).toMatchObject({ formats: { carousel: true, infographic: false, diagram: true }, pauseAfterCarousel: true });
    expect(() => createProject(db, { sourceIds: [src], modelId: model.id, presets: ["shorts-9x16"] })).toThrow("Carousel needs a size that serves it.");
    expect(() => createProject(db, { sourceIds: [src], modelId: model.id, formats: { carousel: false, infographic: false, diagram: false } })).toThrow("Pick at least one format.");
    expect(createProject(db, { sourceIds: [src], modelId: model.id, presets: ["shorts-9x16"], formats: { carousel: false, infographic: false } }).formats).toEqual({ carousel: false, infographic: false, diagram: true });
  });

  it("stores the infographic and diagram specs and the stale flag", () => {
    const db = tempDb();
    const model = createModel(db, { name: "M", provider: "anthropic", model: "m" });
    const p = createProject(db, { sourceIds: [readySource(db)], modelId: model.id });
    expect(getInfographic(db, p.id)).toBeNull();
    const info: Infographic = { title: "T", subtitle: null, points: [], stat: null, take: null, credits: null, issues: [] };
    saveInfographic(db, p.id, info);
    expect(getInfographic(db, p.id)).toEqual(info);
    const d: Diagram = { ...postFields, n: 1, title: "Loop", sourceImageId: null, nodes: [], edges: [], groups: [], steps: [], issues: ["x"] };
    saveDiagrams(db, p.id, [d, { ...d, n: 2, title: "Two" }]);
    expect(getDiagrams(db, p.id).map((x) => [x.n, x.title, x.issues])).toEqual([[1, "Loop", ["x"]], [2, "Two", ["x"]]]);
    saveDiagrams(db, p.id, [d]);
    expect(getDiagrams(db, p.id)).toHaveLength(1);
    setStale(db, p.id, true);
    expect(getProject(db, p.id)!.derivedStale).toBe(true);
  });
});
