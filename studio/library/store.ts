import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { json, now, parseJson, type Db } from "../../server/db/client";
import type { Passage, ReadResult, Source, SourceImage, SourceKind } from "../types";
import { splitPassages } from "./passages";

const toSource = (r: any): Source => ({
  id: r.id, kind: r.kind, origin: r.origin, title: r.title, authors: parseJson<string[]>(r.authors, []), publishedAt: r.published_at,
  mine: !!r.mine, status: r.status, error: r.error, addedAt: r.added_at, readAt: r.read_at,
});
const toImage = (r: any): SourceImage => ({
  id: r.id, sourceId: r.source_id, n: r.n, path: r.path, width: r.width, height: r.height, caption: r.caption, description: r.description, slideWorthy: !!r.slide_worthy,
});

export function createSource(db: Db, kind: SourceKind, origin: string): { source: Source; existed: boolean } {
  const existing = db.prepare("select * from studio_sources where origin = ? and user_id = 'local'").get(origin);
  if (existing) return { source: toSource(existing), existed: true };
  const id = Number(db.prepare("insert into studio_sources (kind, origin, status, added_at) values (?, ?, 'reading', ?)").run(kind, origin, now()).lastInsertRowid);
  return { source: getSource(db, id)!, existed: false };
}

export function getSource(db: Db, id: number): Source | undefined {
  const r = db.prepare("select * from studio_sources where id = ? and user_id = 'local'").get(id);
  return r ? toSource(r) : undefined;
}

export function listSources(db: Db, opts: { q?: string; kind?: SourceKind } = {}): Source[] {
  const where = ["user_id = 'local'"];
  const args: unknown[] = [];
  if (opts.kind) { where.push("kind = ?"); args.push(opts.kind); }
  if (opts.q) {
    const like = `%${opts.q.replace(/[\\%_]/g, "\\$&")}%`;
    where.push("(title like ? escape '\\' or origin like ? escape '\\')");
    args.push(like, like);
  }
  return db.prepare(`select * from studio_sources where ${where.join(" and ")} order by added_at desc, id desc`).all(...args).map(toSource);
}

// Width and height sit in a PNG's first chunk, and readers hand over PNG only.
const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

export function storeRead(db: Db, sourceDir: string, sourceId: number, read: ReadResult, mine: boolean): void {
  const dir = join(sourceDir, String(sourceId));
  const passages = splitPassages(read.paragraphs);
  db.transaction(() => {
    if (!getSource(db, sourceId)) throw new Error(`No source ${sourceId}`);
    db.prepare("delete from studio_passages where source_id = ?").run(sourceId);
    db.prepare("delete from studio_images where source_id = ?").run(sourceId);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const addPassage = db.prepare("insert into studio_passages (source_id, n, section, text) values (?, ?, ?, ?)");
    passages.forEach((p, i) => addPassage.run(sourceId, i + 1, p.section, p.text));
    const addImage = db.prepare("insert into studio_images (source_id, n, path, width, height, caption) values (?, ?, ?, ?, ?, ?)");
    read.images.forEach((img, i) => {
      const path = join(dir, `${i + 1}.png`);
      writeFileSync(path, img.bytes);
      const { width, height } = pngSize(img.bytes);
      addImage.run(sourceId, i + 1, path, width, height, img.caption);
    });
    db.prepare("update studio_sources set kind = ?, title = ?, authors = ?, published_at = ?, mine = ?, status = 'ready', error = null, read_at = ? where id = ?")
      .run(read.kind, read.title, json(read.authors), read.publishedAt, mine ? 1 : 0, now(), sourceId);
  })();
}

export function failSource(db: Db, id: number, error: string): void {
  db.prepare("update studio_sources set status = 'failed', error = ? where id = ? and user_id = 'local'").run(error, id);
}

// Passages and images carry no user_id; they are scoped through their source.
export function getPassages(db: Db, sourceIds: number[]): Passage[] {
  if (!sourceIds.length) return [];
  const marks = sourceIds.map(() => "?").join(",");
  return db
    .prepare(`select p.* from studio_passages p join studio_sources s on s.id = p.source_id where s.user_id = 'local' and p.source_id in (${marks}) order by p.source_id, p.n`)
    .all(...sourceIds)
    .map((r: any): Passage => ({ id: r.id, sourceId: r.source_id, n: r.n, section: r.section, text: r.text }));
}

export function getPassage(db: Db, id: number): (Passage & { gloss: string | null }) | undefined {
  const r = db.prepare("select p.* from studio_passages p join studio_sources s on s.id = p.source_id where s.user_id = 'local' and p.id = ?").get(id) as any;
  return r ? { id: r.id, sourceId: r.source_id, n: r.n, section: r.section, text: r.text, gloss: r.gloss } : undefined;
}

export function setGloss(db: Db, id: number, gloss: string): void {
  db.prepare("update studio_passages set gloss = ? where id = ? and source_id in (select id from studio_sources where user_id = 'local')").run(gloss, id);
}

export function getImages(db: Db, sourceIds: number[]): SourceImage[] {
  if (!sourceIds.length) return [];
  const marks = sourceIds.map(() => "?").join(",");
  return db
    .prepare(`select i.* from studio_images i join studio_sources s on s.id = i.source_id where s.user_id = 'local' and i.source_id in (${marks}) order by i.source_id, i.n`)
    .all(...sourceIds)
    .map(toImage);
}

export function setMine(db: Db, id: number, mine: boolean): void {
  db.prepare("update studio_sources set mine = ? where id = ? and user_id = 'local'").run(mine ? 1 : 0, id);
}

export function projectsUsing(db: Db, id: number): string[] {
  return db
    .prepare(
      `select distinct p.title from studio_project_sources ps join studio_projects p on p.id = ps.project_id
       where ps.source_id = ? and p.user_id = 'local' order by p.title`,
    )
    .all(id)
    .map((r: any) => r.title as string);
}

export function deleteSource(db: Db, id: number, sourceDir?: string): { ok: true } | { ok: false; projects: string[] } {
  const projects = projectsUsing(db, id);
  if (projects.length) return { ok: false, projects };
  const res = db.prepare("delete from studio_sources where id = ? and user_id = 'local'").run(id);
  if (res.changes && sourceDir) rmSync(join(sourceDir, String(id)), { recursive: true, force: true });
  return { ok: true };
}
