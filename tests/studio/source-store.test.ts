import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { createSource, deleteSource, failSource, getImages, getPassages, getSource, listSources, setMine, storeRead } from "../../studio/library/store";
import type { ReadResult } from "../../studio/types";
import { tempDb } from "../helpers/db";

const para = (c: string) => ({ section: "S", text: c.repeat(300) });
const read = (over: Partial<ReadResult> = {}): ReadResult => ({ kind: "blog", origin: "https://b.com/x", title: "T", authors: ["Ann"], publishedAt: 5, paragraphs: [para("a")], images: [], ...over });
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#fff" } }).png().toBuffer();

let db: ReturnType<typeof tempDb>;
let dir: string;
beforeEach(() => { db = tempDb(); dir = mkdtempSync(join(tmpdir(), "src-")); });

describe("source store", () => {
  it("dedupes by origin", () => {
    const a = createSource(db, "blog", "https://b.com/x");
    expect(a.source.status).toBe("reading");
    expect(createSource(db, "blog", "https://b.com/x")).toMatchObject({ existed: true, source: { id: a.source.id } });
  });
  it("storeRead saves passages, images and metadata; refresh replaces them", async () => {
    const { source } = createSource(db, "blog", "https://b.com/x");
    storeRead(db, dir, source.id, read({ images: [{ bytes: await png(30, 20), caption: "fig" }] }), true);
    expect(getSource(db, source.id)).toMatchObject({ status: "ready", title: "T", authors: ["Ann"], mine: true });
    expect(getSource(db, source.id)!.readAt).not.toBeNull();
    const [img] = getImages(db, [source.id]);
    expect(img).toMatchObject({ n: 1, width: 30, height: 20, caption: "fig" });
    expect(img.path).toBe(join(dir, String(source.id), "1.png"));
    expect(existsSync(img.path)).toBe(true);

    storeRead(db, dir, source.id, read({ paragraphs: [para("b")] }), false);
    expect(getPassages(db, [source.id]).map((p) => p.text[0])).toEqual(["b"]);
    expect(getImages(db, [source.id])).toEqual([]);
    expect(existsSync(img.path)).toBe(false);
    expect(getSource(db, source.id)!.mine).toBe(false);
  });
  it("fails, lists newest first with q and kind filters, and toggles mine", () => {
    const a = createSource(db, "blog", "https://b.com/one").source;
    const b = createSource(db, "arxiv", "arxiv:2401.1").source;
    db.prepare("update studio_sources set added_at = added_at + 10 where id = ?").run(b.id);
    failSource(db, a.id, "paywall");
    expect(getSource(db, a.id)).toMatchObject({ status: "failed", error: "paywall" });
    expect(listSources(db).map((s) => s.id)).toEqual([b.id, a.id]);
    expect(listSources(db, { q: "one" }).map((s) => s.id)).toEqual([a.id]);
    expect(listSources(db, { kind: "arxiv" }).map((s) => s.id)).toEqual([b.id]);
    setMine(db, a.id, true);
    expect(getSource(db, a.id)!.mine).toBe(true);
  });
  it("refuses to delete a source a project uses, naming the project", () => {
    const { source } = createSource(db, "blog", "https://b.com/x");
    const pid = Number(db.prepare("insert into studio_projects (title, model_id, presets, state, created_at, updated_at) values ('Eval loops', 1, '[]', 'angles', 1, 1)").run().lastInsertRowid);
    db.prepare("insert into studio_project_sources (project_id, source_id) values (?, ?)").run(pid, source.id);
    expect(deleteSource(db, source.id, dir)).toEqual({ ok: false, projects: ["Eval loops"] });
    expect(getSource(db, source.id)).toBeDefined();
    db.prepare("delete from studio_projects where id = ?").run(pid);
    expect(deleteSource(db, source.id, dir)).toEqual({ ok: true });
    expect(getSource(db, source.id)).toBeUndefined();
  });
  it("delete removes passages, images and the image folder", async () => {
    const { source } = createSource(db, "blog", "https://b.com/x");
    storeRead(db, dir, source.id, read({ images: [{ bytes: await png(4, 4), caption: null }] }), false);
    deleteSource(db, source.id, dir);
    expect(getPassages(db, [source.id])).toEqual([]);
    expect(existsSync(join(dir, String(source.id)))).toBe(false);
  });
});
