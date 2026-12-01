import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { tempDb } from "../helpers/db";
import { PNG } from "../helpers/media";

async function setup() {
  const db = tempDb();
  const home = mkdtempSync(join(tmpdir(), "ah-"));
  const app = await buildApp({ db, config: loadConfig({ AGENT_HUB_HOME: home }) });
  const project = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('Agents', 1, '[]', 'done', 1, 1)").run().lastInsertRowid);
  db.prepare("update studio_projects set chosen_angle = ? where id = ?").run(JSON.stringify({ hook: "Agents need memory", audience: "a", argument: "b", slideCount: 3 }), project);
  const add = (kind: string, name: string, bytes: Buffer, slideN: number | null = null, p = project) => {
    const path = join(home, name);
    writeFileSync(path, bytes);
    return Number(
      db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, created_at) values (?, 'carousel-4x5', ?, 'carousel', ?, ?, 1)").run(p, kind, slideN, path).lastInsertRowid,
    );
  };
  return { db, app, project, add };
}

describe("publishing from Studio", () => {
  it("makes a draft from the chosen files, in the order given, with the angle as a starting caption", async () => {
    const { app, project, add } = await setup();
    const s1 = add("png", "1.png", PNG, 1);
    const s2 = add("png", "2.png", Buffer.concat([PNG, Buffer.from([0])]), 2);
    const mp4 = add("mp4", "v.mp4", Buffer.from("fake mp4"));
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${project}/draft`, payload: { outputIds: [s2, s1] } });
    expect(res.statusCode).toBe(200);
    const d = res.json();
    expect(d).toMatchObject({ status: "draft", caption: "Agents need memory", targets: [] });
    expect(d.media.map((m: any) => [m.kind, m.name])).toEqual([["image", "2.png"], ["image", "1.png"]]);
    const v = (await app.inject({ method: "POST", url: `/api/studio/projects/${project}/draft`, payload: { outputIds: [mp4] } })).json();
    expect(v.media.map((m: any) => m.kind)).toEqual(["video"]);
    expect((await app.inject(`/api/drafts/${d.id}`)).json().media).toHaveLength(2);
  });

  it("refuses files the posting sites can't take, other projects' files, and an empty pick", async () => {
    const { db, app, project, add } = await setup();
    const gif = add("gif", "a.gif", Buffer.from("GIF89a"));
    const other = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('x', 1, '[]', 'done', 1, 1)").run().lastInsertRowid);
    const theirs = add("png", "t.png", PNG, 1, other);
    const post = (outputIds: unknown) => app.inject({ method: "POST", url: `/api/studio/projects/${project}/draft`, payload: { outputIds } });
    const mp3 = add("mp3", "a.mp3", Buffer.from("ID3"));
    const m = await post([mp3]);
    expect(m.statusCode).toBe(400);
    expect(m.json().error).toMatch(/voiceover/);
    expect((await post([theirs])).statusCode).toBe(400);
    expect((await post([])).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `/api/studio/projects/999/draft`, payload: { outputIds: [mp3] } })).statusCode).toBe(404);
    expect((await app.inject("/api/drafts")).json()).toHaveLength(0);
    const g = (await post([gif])).json();
    expect(g.media.map((x: any) => [x.kind, x.mime])).toEqual([["image", "image/gif"]]);
  });
});
