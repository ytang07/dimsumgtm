import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { exclusive } from "../../studio/create/runner";
import { tempDb } from "../helpers/db";
import { PNG } from "../helpers/media";

async function setup() {
  const db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const app = await buildApp({ db, config });
  const project = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('p', 1, '[]', 'done', 1, 1)").run().lastInsertRowid);
  const dir = join(config.studioDir, "projects", String(project), "out");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "1.png");
  writeFileSync(path, PNG);
  const output = Number(db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, created_at) values (?, 'carousel-4x5', 'png', 'carousel', 1, ?, 1)").run(project, path).lastInsertRowid);
  return { db, app, project, output, dir: join(config.studioDir, "projects", String(project)) };
}

describe("deleting a Studio project", () => {
  it("removes the project, its records and its files, and keeps drafts made from it", async () => {
    const { db, app, project, output, dir } = await setup();
    const draft = (await app.inject({ method: "POST", url: `/api/studio/projects/${project}/draft`, payload: { outputIds: [output] } })).json();
    const res = await app.inject({ method: "DELETE", url: `/api/studio/projects/${project}` });
    expect(res.statusCode).toBe(204);
    expect((await app.inject(`/api/studio/projects/${project}`)).statusCode).toBe(404);
    expect(db.prepare("select count(*) n from studio_outputs").get()).toEqual({ n: 0 });
    expect(existsSync(dir)).toBe(false);
    const kept = (await app.inject(`/api/drafts/${draft.id}`)).json();
    expect(kept.media).toHaveLength(1);
    expect((await app.inject(`/api/media/${kept.media[0].id}`)).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/studio/projects/${project}` })).statusCode).toBe(404);
  });

  it("refuses while the project is working on a step", async () => {
    const { app, project, dir } = await setup();
    let finish!: () => void;
    const work = exclusive(project, () => new Promise<void>((r) => (finish = r)));
    const res = await app.inject({ method: "DELETE", url: `/api/studio/projects/${project}` });
    expect(res.statusCode).toBe(409);
    expect(existsSync(dir)).toBe(true);
    finish();
    await work;
  });
});
