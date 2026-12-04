import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { tempDb } from "../helpers/db";
import { PNG } from "../helpers/media";
import { call, scriptedProvider, type Turn } from "../helpers/scripted-provider";

// A GIF header that says 540×675.
const GIF = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0x1c, 0x02, 0xa3, 0x02]), Buffer.alloc(20)]);

async function setup(turns: Turn[] = []) {
  const db = tempDb();
  const home = mkdtempSync(join(tmpdir(), "ah-"));
  const provider = scriptedProvider(turns);
  const app = await buildApp({ db, config: loadConfig({ AGENT_HUB_HOME: home }), providerFor: () => provider } as any);
  const project = Number(
    db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('Agents', 1, '[\"carousel-4x5\",\"carousel-3x4\",\"shorts-9x16\"]', 'done', 1, 1)").run().lastInsertRowid,
  );
  db.prepare("update studio_projects set chosen_angle = ? where id = ?").run(JSON.stringify({ hook: "Agents need memory", audience: "builders", argument: "b", slideCount: 3 }), project);
  db.prepare("insert into studio_diagrams (project_id, n, spec) values (?, 1, ?)").run(
    project,
    JSON.stringify({ title: "Memory loop", nodes: [], edges: [], groups: [], steps: [{ nodeIds: [], edgeIds: [], caption: "The agent writes notes", claim: null }], hook: "Why agents forget", answer: "Notes outlive the context" }),
  );
  let k = 0;
  const add = (kind: string, preset: string, bytes: Buffer, o: { slideN?: number; diagramN?: number; format?: string } = {}) => {
    const path = join(home, `${++k}.${kind === "mp4" ? "mp4" : kind === "gif" ? "gif" : "png"}`);
    writeFileSync(path, bytes);
    return Number(
      db
        .prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, diagram_n, path, created_at) values (?, ?, ?, ?, ?, ?, ?, 1)")
        .run(project, preset, kind, o.format ?? "diagram", o.slideN ?? null, o.diagramN ?? null, path).lastInsertRowid,
    );
  };
  return { db, app, project, add, provider };
}

describe("Studio pieces for New draft", () => {
  it("lists each postable piece with its size and the sites it was made for", async () => {
    const { app, project, add } = await setup();
    const s2 = add("png", "carousel-4x5", PNG, { slideN: 2, format: "carousel" });
    const s1 = add("png", "carousel-4x5", PNG, { slideN: 1, format: "carousel" });
    const v34 = add("mp4", "carousel-3x4", Buffer.from("v"), { diagramN: 1 });
    const v916 = add("mp4", "shorts-9x16", Buffer.from("v"), { diagramN: 1 });
    const gif = add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    add("mp3", "carousel-4x5", Buffer.from("ID3"), { diagramN: 1 });
    add("diagram-still", "carousel-4x5", PNG, { diagramN: 1 });

    const list = (await app.inject("/api/studio/pieces")).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ projectId: project, title: "Agents" });
    const pieces = list[0].pieces;
    expect(pieces.map((p: any) => p.label)).toEqual(["Carousel", "Diagram 1 video", "Diagram 1 video", "Diagram 1 GIF"]);

    expect(pieces[3].suggested).toEqual({ caption: "Why agents forget\n\nThe agent writes notes\n\nNotes outlive the context", xCaption: "Why agents forget" });
    expect(pieces[0]).toMatchObject({ kind: "carousel", width: 1080, height: 1350, ratio: "4:5", outputIds: [s1, s2] });
    expect(pieces[0].platforms).toEqual([{ name: "Instagram", inPublish: true }, { name: "LinkedIn", inPublish: true }]);
    expect(pieces[1]).toMatchObject({ preset: "carousel-3x4", ratio: "3:4", outputIds: [v34], platforms: [{ name: "RedNote", inPublish: false }] });
    expect(pieces[2]).toMatchObject({ width: 1080, height: 1920, ratio: "9:16", outputIds: [v916], platforms: [{ name: "YouTube Shorts", inPublish: false }] });
    // A GIF reports its own size, and isn't for Instagram.
    expect(pieces[3]).toMatchObject({ kind: "gif", width: 540, height: 675, ratio: "4:5", outputIds: [gif] });
    expect(pieces[3].platforms).toEqual([{ name: "Instagram", inPublish: false }, { name: "LinkedIn", inPublish: true }, { name: "X", inPublish: true }]);
  });

  it("writes a caption and an X version from the piece's own text", async () => {
    const { app, project, add, provider } = await setup([
      [call("write_caption", { caption: "Agents forget. Here's the loop that fixes it.", xCaption: "x".repeat(281) })],
      [call("write_caption", { caption: "Agents forget. Here's the loop that fixes it.", xCaption: "Agents forget. Notes don't." })],
    ]);
    add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    const key = (await app.inject("/api/studio/pieces")).json()[0].pieces[0].key;
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ caption: "Agents forget. Here's the loop that fixes it.", xCaption: "Agents forget. Notes don't." });
    // The first X version was too long, so it was asked again.
    expect(provider.requests).toHaveLength(2);
    const asked = JSON.stringify(provider.requests[0].messages);
    expect(asked).toContain("Memory loop");
    expect(asked).toContain("The agent writes notes");
    expect(asked).toContain("Agents need memory");
    expect(asked).toContain("540×675");

    expect((await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key: "nope" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `/api/studio/projects/999/caption`, payload: { key } })).statusCode).toBe(404);
  });

  it("generates relevant inline tags and keeps them editable through draft save and reload", async () => {
    const { app, project, add, provider } = await setup([
      [call("write_caption", { caption: "Notes outlive context. #AI", xCaption: "Notes outlive context.", hashtags: ["#AI", "#AgentMemory", "#Agents"], xHashtags: ["#AI", "#Agents"] })],
    ]);
    const output = add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    const key = (await app.inject("/api/studio/pieces")).json()[0].pieces[0].key;
    const generated = (await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key } })).json();
    expect(generated).toEqual({ caption: "Notes outlive context. #AI\n\n#AgentMemory #Agents", xCaption: "Notes outlive context.\n\n#AI #Agents" });
    expect(provider.requests[0].system).toContain("grounded in the piece's subject and audience");
    const caption = generated.caption.replace("#AgentMemory", "#MyMemory").replace(" #Agents", "");
    const res = await app.inject({ method: "POST", url: "/api/studio/drafts", payload: { items: [{ projectId: project, outputIds: [output], caption, xCaption: generated.xCaption }] } });
    expect(res.statusCode).toBe(200);
    const saved = (await app.inject(`/api/drafts/${res.json()[0].id}`)).json();
    expect(saved.caption).toBe(caption);
    expect(saved.siteCaptions.x).toBe(generated.xCaption);
  });

  it("retries invalid hashtags and keeps an X caption at its limit without truncating it", async () => {
    const { app, project, add, provider } = await setup([
      [call("write_caption", { caption: "Notes outlive context.", xCaption: "x".repeat(280), hashtags: ["two words"], xHashtags: ["#Agents"] })],
      [call("write_caption", { caption: "Notes outlive context.", xCaption: "x".repeat(280), hashtags: ["#AgentMemory"], xHashtags: ["#Agents"] })],
    ]);
    add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    const key = (await app.inject("/api/studio/pieces")).json()[0].pieces[0].key;
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ caption: "Notes outlive context.\n\n#AgentMemory", xCaption: "x".repeat(280) });
    expect(provider.requests).toHaveLength(2);
  });

  it("suggests tags from current captions without regenerating the script or persisting changes", async () => {
    const { app, project, add, provider } = await setup([
      [call("suggest_hashtags", { hashtags: ["AgentMemory", "#agentmemory", "#AI"], xHashtags: ["#Agents"] })],
    ]);
    add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    const key = (await app.inject("/api/studio/pieces")).json()[0].pieces[0].key;
    const res = await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key, mode: "hashtags", caption: "My edited script #AI", xCaption: "My short edit" } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ hashtags: ["#AgentMemory", "#AI"], xHashtags: ["#Agents"] });
    const asked = JSON.stringify(provider.requests[0].messages);
    expect(asked).toContain("My edited script #AI");
    expect(asked).toContain("My short edit");
    expect(asked).toContain("The agent writes notes");
    expect((await app.inject("/api/drafts")).json()).toEqual([]);
    expect((await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key, mode: "hashtags", caption: 2 } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: `/api/studio/projects/${project}/caption`, payload: { key, mode: "unknown" } })).statusCode).toBe(400);
  });

  it("makes one draft per piece with its caption and X caption, or none if any piece fails", async () => {
    const { app, project, add } = await setup();
    const s1 = add("png", "carousel-4x5", PNG, { slideN: 1, format: "carousel" });
    const gif = add("gif", "carousel-4x5", GIF, { diagramN: 1 });
    const mp3 = add("mp3", "carousel-4x5", Buffer.from("ID3"), { diagramN: 1 });
    const post = (items: unknown) => app.inject({ method: "POST", url: "/api/studio/drafts", payload: { items } });

    const bad = await post([{ projectId: project, outputIds: [s1] }, { projectId: project, outputIds: [mp3] }]);
    expect(bad.statusCode).toBe(400);
    expect((await app.inject("/api/drafts")).json()).toHaveLength(0);
    expect((await post([])).statusCode).toBe(400);

    const res = await post([
      { projectId: project, outputIds: [s1], caption: "Carousel words", xCaption: "Short words" },
      { projectId: project, outputIds: [gif] },
    ]);
    expect(res.statusCode).toBe(200);
    const [a, b] = res.json();
    expect(a).toMatchObject({ status: "draft", caption: "Carousel words", siteCaptions: { x: "Short words" }, targets: [] });
    // With no caption given, the draft starts from the piece's script and remembers the piece.
    expect(b).toMatchObject({ caption: "Why agents forget\n\nThe agent writes notes\n\nNotes outlive the context", siteCaptions: { x: "Why agents forget" }, studio: { projectId: project, key: `${project}:gif:${gif}` } });
    expect(a.studio).toEqual({ projectId: project, key: `${project}:carousel:carousel-4x5` });
    expect(b.media.map((m: any) => m.mime)).toEqual(["image/gif"]);
    expect((await app.inject(`/api/drafts/${a.id}`)).json().siteCaptions).toEqual({ x: "Short words" });
  });
});
