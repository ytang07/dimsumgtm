import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { openDb } from "../../server/db/client";
import { MIGRATIONS } from "../../server/db/schema";
import { MAX_DIAGRAMS } from "../../studio/create/diagrams";
import { getDiagrams, getOutputs } from "../../studio/create/projects";

describe("diagram carousels data", () => {
  it("migrates diagram stills to diagram_n, allows deck slides, and fills new spec fields for older diagrams", () => {
    const path = join(mkdtempSync(join(tmpdir(), "ah-dc-")), "data.db");
    const old = new Database(path);
    const prev = MIGRATIONS.findIndex((m) => m.includes("'diagram-slide'") && !m.includes("'mp3'")); // the database just before the diagram-carousels migration
    for (let i = 0; i < prev; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${prev}`);
    old.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('p', 1, '[\"carousel-4x5\"]', 'review', 1, 1)").run();
    old.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, created_at) values (1, 'carousel-4x5', 'diagram-still', 'diagram', 2, '/s.png', 1)").run();
    const claim = { text: "It acts.", kind: "fact", passageIds: [1], status: "traced", reason: null, keptAt: null };
    const spec = { title: "Loop", sourceImageId: null, nodes: [], edges: [], groups: [], steps: [{ nodeIds: [], edgeIds: [], caption: "It thinks.", claim: { ...claim, text: "It thinks." } }, { nodeIds: [], edgeIds: [], caption: "It acts.", claim }] };
    old.prepare("insert into studio_diagrams (project_id, n, spec, issues) values (1, 1, ?, '[]')").run(JSON.stringify(spec));
    old.close();
    const db = openDb(path);
    expect(getOutputs(db, 1).map((o) => [o.kind, o.slideN, o.diagramN])).toEqual([["diagram-still", null, 2]]);
    db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, diagram_n, path, created_at) values (1, 'carousel-4x5', 'diagram-slide', 'diagram', 1, 1, '/d.png', 1)").run();
    expect(getDiagrams(db, 1)[0]).toMatchObject({ hook: "Loop", answer: "It acts.", answerClaim: claim, placeAfter: null });
  });

  it("allows five diagrams per source", () => {
    expect(MAX_DIAGRAMS).toBe(5);
  });
});
