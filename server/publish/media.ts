import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../db/client";

export type MediaKind = "image" | "video" | "pdf";

export const MEDIA_TYPES: Record<string, { kind: MediaKind; ext: string }> = {
  "image/jpeg": { kind: "image", ext: "jpg" },
  "image/png": { kind: "image", ext: "png" },
  "image/gif": { kind: "image", ext: "gif" },
  "video/mp4": { kind: "video", ext: "mp4" },
  "video/quicktime": { kind: "video", ext: "mov" },
  "application/pdf": { kind: "pdf", ext: "pdf" },
};

export interface MediaRow {
  id: number;
  sha256: string;
  path: string;
  kind: MediaKind;
  mime: string;
  bytes: number;
  name: string | null;
}

export class UnsupportedMediaError extends Error {
  constructor(mime: string) {
    super(`${mime || "This file type"} isn't supported. Use JPEG, PNG, GIF, MP4, MOV or PDF.`);
  }
}

const toRow = (r: any): MediaRow => ({ id: r.id, sha256: r.sha256, path: r.path, kind: r.kind, mime: r.mime, bytes: r.bytes, name: r.name });

// Files are stored by content hash and never changed in place, so an approved draft's media can't shift under it.
export function saveMedia(db: Db, mediaDir: string, bytes: Buffer, mime: string, name?: string): MediaRow {
  const type = MEDIA_TYPES[mime];
  if (!type) throw new UnsupportedMediaError(mime);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const existing = db.prepare("select * from media where sha256 = ? and user_id = 'local'").get(sha256);
  if (existing) return toRow(existing);
  const path = join(mediaDir, `${sha256}.${type.ext}`);
  if (!existsSync(path)) writeFileSync(path, bytes);
  const id = Number(
    db.prepare("insert into media (sha256, path, kind, mime, bytes, name) values (?, ?, ?, ?, ?, ?)").run(sha256, path, type.kind, mime, bytes.length, name ?? null)
      .lastInsertRowid,
  );
  return getMedia(db, id)!;
}

export function getMedia(db: Db, id: number): MediaRow | undefined {
  const r = db.prepare("select * from media where id = ? and user_id = 'local'").get(id);
  return r ? toRow(r) : undefined;
}

export const publicMedia = ({ path: _path, ...rest }: MediaRow) => rest;
