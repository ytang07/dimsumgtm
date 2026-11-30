import { describe, expect, it } from "vitest";
import { applyExtracted } from "../../studio/style/rules";
import { DEFAULT_MOTION, getBrand, saveBrand, SettingsPatch } from "../../studio/style/store";
import { tempDb } from "../helpers/db";

describe("motion settings", () => {
  it("defaults, then merges one field at a time", () => {
    const db = tempDb();
    expect(getBrand(db).settings.motion).toEqual(DEFAULT_MOTION);
    saveBrand(db, { settings: { motion: { speed: "slow" } } });
    expect(getBrand(db).settings.motion).toEqual({ ...DEFAULT_MOTION, speed: "slow" });
    saveBrand(db, { settings: { motion: { emphasis: false } } });
    expect(getBrand(db).settings.motion).toEqual({ ...DEFAULT_MOTION, speed: "slow", emphasis: false });
  });
  it("validates motion patches", () => {
    expect(SettingsPatch.safeParse({ motion: { speed: "warp" } }).success).toBe(false);
    expect(SettingsPatch.safeParse({ motion: { zoom: true } }).success).toBe(false);
    expect(SettingsPatch.safeParse({ motion: { transition: "none", emphasis: false } }).success).toBe(true);
  });
  it("a remembered rule can set motion", () => {
    const db = tempDb();
    applyExtracted(db, { pieceOnly: "", always: [{ text: "Animations should be slower, no zoom.", replaces: [] }], settings: { motion: { speed: "slow", emphasis: false } } }, { projectId: 1, checkin: 3 });
    expect(getBrand(db).settings.motion).toMatchObject({ speed: "slow", emphasis: false, entrance: "rise" });
  });
});

describe("phase 2 migration", () => {
  it("allows mp4 and gif outputs with a note, and projects animate by default", () => {
    const db = tempDb();
    const p = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('t', 1, '[]', 'review', 1, 1)").run().lastInsertRowid);
    expect((db.prepare("select animate from studio_projects where id = ?").get(p) as any).animate).toBe(1);
    db.prepare("insert into studio_outputs (project_id, preset, kind, path, note, created_at) values (?, 'square', 'mp4', '/x.mp4', null, 1)").run(p);
    db.prepare("insert into studio_outputs (project_id, preset, kind, path, note, created_at) values (?, 'square', 'gif', '/x.gif', 'big', 1)").run(p);
    expect(() => db.prepare("insert into studio_outputs (project_id, preset, kind, path, created_at) values (?, 'square', 'webm', '/x', 1)").run(p)).toThrow(/CHECK/);
    db.prepare("delete from studio_projects where id = ?").run(p);
    expect((db.prepare("select count(*) n from studio_outputs").get() as any).n).toBe(0);
  });
});

describe("phase 2 migration on a phase 1 database", () => {
  it("keeps existing outputs and projects", async () => {
    const { mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const Database = (await import("better-sqlite3")).default;
    const { MIGRATIONS } = await import("../../server/db/schema");
    const { openDb } = await import("../../server/db/client");
    const path = join(mkdtempSync(join(tmpdir(), "ah-mig-")), "data.db");
    const old = new Database(path);
    old.pragma("foreign_keys = ON");
    const phase1 = MIGRATIONS.length - 1;
    for (let i = 0; i < phase1; i++) old.exec(MIGRATIONS[i]);
    old.pragma(`user_version = ${phase1}`);
    old.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('p', 1, '[\"square\"]', 'review', 1, 1)").run();
    old.prepare("insert into studio_outputs (project_id, preset, kind, slide_n, path, created_at) values (1, 'square', 'png', 1, '/a.png', 5)").run();
    old.close();
    const db = openDb(path);
    expect(db.pragma("user_version", { simple: true })).toBe(MIGRATIONS.length);
    expect(db.prepare("select id, project_id, kind, slide_n, path, note, created_at from studio_outputs").all()).toEqual([{ id: 1, project_id: 1, kind: "png", slide_n: 1, path: "/a.png", note: null, created_at: 5 }]);
    expect((db.prepare("select animate from studio_projects").get() as any).animate).toBe(1);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });
});
