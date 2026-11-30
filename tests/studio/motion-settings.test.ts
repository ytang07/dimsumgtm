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
