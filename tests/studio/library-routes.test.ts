import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../server/config";
import { ReadError } from "../../studio/library/errors";
import { ownDomains, whenSettled } from "../../studio/library/add";
import type { ReadResult } from "../../studio/types";
import { tempDb } from "../helpers/db";
import { call, scriptedProvider } from "../helpers/scripted-provider";

const png = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#369" } }).png().toBuffer();
const result = async (over: Partial<ReadResult> = {}): Promise<ReadResult> => ({
  kind: "blog", origin: "https://b.com/x", title: "A post", authors: ["Ann"], publishedAt: 1,
  paragraphs: [{ section: "Intro", text: "word ".repeat(80) }], images: [{ bytes: await png(), caption: "fig" }], ...over,
});

let db: ReturnType<typeof tempDb>;
const post = (app: any, url: string, payload: unknown) => app.inject({ method: "POST", url, payload });

describe("library routes", () => {
  it("adds a link in the background, dedupes, and serves passages and images", async () => {
    const blog = vi.fn(async () => result());
    const app2 = await setupWith({ blog });
    const res = await post(app2, "/api/studio/sources", { url: "https://b.com/x" });
    expect(res.json()).toMatchObject({ existed: false, source: { status: "reading" } });
    const id = res.json().source.id;
    await vi.waitFor(async () => expect((await app2.inject({ url: `/api/studio/sources/${id}` })).json().status).toBe("ready"));
    const got = (await app2.inject({ url: `/api/studio/sources/${id}` })).json();
    expect(got.passages.length).toBeGreaterThan(0);
    expect(got.images[0]).not.toHaveProperty("path");
    const imgRes = await app2.inject({ url: `/api/studio/images/${got.images[0].id}` });
    expect(imgRes.headers["content-type"]).toBe("image/png");
    expect((await post(app2, "/api/studio/sources", { url: "https://b.com/x" })).json()).toMatchObject({ existed: true });
    expect(blog).toHaveBeenCalledTimes(1);
  });

  it("fails a source with the reader's message", async () => {
    const app = await setupWith({ blog: async () => { throw new ReadError("Couldn't find an article on this page."); } });
    const id = (await post(app, "/api/studio/sources", { url: "https://b.com/paywall" })).json().source.id;
    await whenSettled(id);
    expect((await app.inject({ url: `/api/studio/sources/${id}` })).json()).toMatchObject({ status: "failed", error: "Couldn't find an article on this page." });
  });

  it("uses the canonical arXiv origin for every link form", async () => {
    const arxiv = vi.fn(async () => result({ kind: "arxiv", origin: "https://arxiv.org/abs/2401.00001" }));
    const app = await setupWith({ arxiv });
    const a = (await post(app, "/api/studio/sources", { url: "https://arxiv.org/pdf/2401.00001" })).json();
    const b = (await post(app, "/api/studio/sources", { url: "https://arxiv.org/abs/2401.00001v2" })).json();
    expect(a.source.origin).toBe("https://arxiv.org/abs/2401.00001");
    expect(b).toMatchObject({ existed: true, source: { id: a.source.id } });
  });

  it("describes images with a model and skips them when the provider throws", async () => {
    const blog = async () => result();
    const p = scriptedProvider([(req) => {
      const text = JSON.stringify(req.messages);
      const id = Number(/Image (\d+)/.exec(text)![1]);
      return [call("describe_images", { images: [{ imageId: id, description: "Bar chart", slideWorthy: true }] })];
    }]);
    const app = await setupWith({ blog }, { providerFor: () => p });
    const id = (await post(app, "/api/studio/sources", { url: "https://b.com/d", modelId: 1 })).json().source.id;
    await whenSettled(id);
    expect((await app.inject({ url: `/api/studio/sources/${id}` })).json().images[0]).toMatchObject({ description: "Bar chart", slideWorthy: true });

    const app2 = await setupWith({ blog }, { providerFor: () => { throw new Error("no key"); } });
    const id2 = (await post(app2, "/api/studio/sources", { url: "https://b.com/e", modelId: 1 })).json().source.id;
    await whenSettled(id2);
    expect((await app2.inject({ url: `/api/studio/sources/${id2}` })).json()).toMatchObject({ status: "ready", images: [{ description: null }] });
  });

  it("defaults mine from the brand kit's own domains, and PATCH changes it", async () => {
    const blog = async () => result();
    const app = await setupWith({ blog });
    db.prepare("insert into studio_brand (kit, settings) values (?, '{}')").run(JSON.stringify({ ownDomains: ["me.dev"] }));
    expect(ownDomains(db)).toEqual(["me.dev"]);
    const own = (await post(app, "/api/studio/sources", { url: "https://www.blog.me.dev/p" })).json().source.id;
    const other = (await post(app, "/api/studio/sources", { url: "https://notme.dev/p" })).json().source.id;
    await Promise.all([whenSettled(own), whenSettled(other)]);
    expect((await app.inject({ url: `/api/studio/sources/${own}` })).json().mine).toBe(true);
    expect((await app.inject({ url: `/api/studio/sources/${other}` })).json().mine).toBe(false);
    const patched = await app.inject({ method: "PATCH", url: `/api/studio/sources/${other}`, payload: { mine: true } });
    expect(patched.json().mine).toBe(true);
  });

  it("accepts uploads, rejects other types, and refuses to refresh a file", async () => {
    const app = await setupWith({});
    const bad = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "application/zip" }, payload: Buffer.from("x") });
    expect(bad.statusCode).toBe(415);
    const body = Buffer.from("# Notes\n\n" + "A paragraph of real text. ".repeat(40));
    const headers = { "content-type": "text/markdown; charset=utf-8", "x-file-name": "notes.md" };
    const up = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers, payload: body });
    expect(up.statusCode).toBe(200);
    const { source } = up.json();
    expect(source.origin).toMatch(/^file:[0-9a-f]{64}$/);
    await whenSettled(source.id);
    const got = (await app.inject({ url: `/api/studio/sources/${source.id}` })).json();
    expect(got).toMatchObject({ status: "ready", kind: "file", mine: true });
    expect((await app.inject({ method: "POST", url: `/api/studio/sources/${source.id}/refresh`, payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers, payload: body })).json().existed).toBe(true);
  });

  it("takes the type from the file name when the browser sends a generic one", async () => {
    const app = await setupWith({});
    const body = Buffer.from("# Notes\n\n" + "Generic type, real markdown. ".repeat(40));
    const up = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "application/octet-stream", "x-file-name": "notes.md" }, payload: body });
    expect(up.statusCode).toBe(200);
    await whenSettled(up.json().source.id);
    expect((await app.inject({ url: `/api/studio/sources/${up.json().source.id}` })).json()).toMatchObject({ status: "ready", title: "Notes" });
    const x = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "text/x-markdown", "x-file-name": "more.markdown" }, payload: Buffer.from("Some text. ".repeat(40)) });
    expect(x.statusCode).toBe(200);
    const zip = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "application/octet-stream", "x-file-name": "archive.zip" }, payload: Buffer.from("x") });
    expect(zip.statusCode).toBe(415);
  });

  it("marks an uploaded PDF as not mine, and text as mine", async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([600, 800]).drawText("Someone else's paper, uploaded as a PDF.", { x: 50, y: 700, size: 12, font });
    const app = await setupWith({});
    const pdf = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "application/pdf", "x-file-name": "paper.pdf" }, payload: Buffer.from(await doc.save()) });
    const txt = await app.inject({ method: "POST", url: "/api/studio/sources/upload", headers: { "content-type": "text/plain", "x-file-name": "mine.txt" }, payload: Buffer.from("My own notes. ".repeat(40)) });
    await Promise.all([whenSettled(pdf.json().source.id), whenSettled(txt.json().source.id)]);
    expect((await app.inject({ url: `/api/studio/sources/${pdf.json().source.id}` })).json()).toMatchObject({ status: "ready", mine: false });
    expect((await app.inject({ url: `/api/studio/sources/${txt.json().source.id}` })).json()).toMatchObject({ status: "ready", mine: true });
  });

  it("refreshes a link source, and returns 409 while it is being read", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let calls = 0;
    const app = await setupWith({ blog: async () => { if (++calls === 2) await gate; return result({ title: `v${calls}` }); } });
    const id = (await post(app, "/api/studio/sources", { url: "https://b.com/r" })).json().source.id;
    await whenSettled(id);
    expect((await post(app, `/api/studio/sources/${id}/refresh`, {})).json().status).toBe("reading");
    expect((await post(app, `/api/studio/sources/${id}/refresh`, {})).statusCode).toBe(409);
    release();
    await whenSettled(id);
    expect((await app.inject({ url: `/api/studio/sources/${id}` })).json()).toMatchObject({ status: "ready", title: "v2" });
  });

  it("lists with q and kind, and refuses to delete a source a project uses", async () => {
    const app = await setupWith({ blog: async () => result() });
    const id = (await post(app, "/api/studio/sources", { url: "https://b.com/list" })).json().source.id;
    await whenSettled(id);
    expect((await app.inject({ url: "/api/studio/sources?q=list&kind=blog" })).json()).toHaveLength(1);
    expect((await app.inject({ url: "/api/studio/sources?kind=arxiv" })).json()).toHaveLength(0);
    const pid = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('Launch', 1, '[]', 'angles', 1, 1)").run().lastInsertRowid);
    db.prepare("insert into studio_project_sources (project_id, source_id) values (?, ?)").run(pid, id);
    const del = await app.inject({ method: "DELETE", url: `/api/studio/sources/${id}` });
    expect(del.statusCode).toBe(409);
    expect(del.json()).toEqual({ error: "In use by Launch. Projects keep the passages they cite, so this source stays while those projects exist.", projects: ["Launch"] });
    db.prepare("delete from studio_projects").run();
    expect((await app.inject({ method: "DELETE", url: `/api/studio/sources/${id}` })).json()).toEqual({ ok: true });
    expect((await app.inject({ url: `/api/studio/sources/${id}` })).statusCode).toBe(404);
  });

  it("refuses to refresh a source a project uses", async () => {
    const blog = vi.fn(async () => result());
    const app = await setupWith({ blog });
    const id = (await post(app, "/api/studio/sources", { url: "https://b.com/used" })).json().source.id;
    await whenSettled(id);
    const pid = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('Launch', 1, '[]', 'angles', 1, 1)").run().lastInsertRowid);
    db.prepare("insert into studio_project_sources (project_id, source_id) values (?, ?)").run(pid, id);
    const res = await post(app, `/api/studio/sources/${id}/refresh`, {});
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This source is used by a project. Branch the project after adding a fresh copy instead.", projects: ["Launch"] });
    expect(blog).toHaveBeenCalledTimes(1);
  });
});

async function setupWith(readers: { blog?: any; arxiv?: any }, extra: Record<string, unknown> = {}) {
  // buildApp doesn't take readers, so register the studio routes directly with injected ones.
  const { default: Fastify } = await import("fastify");
  const { studioRoutes } = await import("../../studio/routes");
  db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, { db, config, readers, ...extra }));
  return app;
}
