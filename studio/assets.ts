import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { now, type Db } from "../server/db/client";

export type AssetRole = "logo" | "headshot" | "font";
export interface AssetRow { id: number; sha256: string; role: AssetRole; path: string; mime: string; name: string | null }

export class UnsupportedImageError extends Error {
  constructor(what = "This file") {
    super(`${what} isn't a supported image or font. Use JPEG, PNG, WebP, GIF or SVG for images, TTF, OTF or WOFF2 for fonts.`);
  }
}

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };
const FONT_EXT: Record<string, string> = { "font/ttf": "ttf", "font/otf": "otf", "font/woff2": "woff2" };

// Every source reader hands the model PNGs, whatever the file was.
export async function toPng(bytes: Buffer): Promise<{ png: Buffer; width: number; height: number }> {
  try {
    const { data, info } = await sharp(bytes).png().toBuffer({ resolveWithObject: true });
    return { png: data, width: info.width, height: info.height };
  } catch {
    throw new UnsupportedImageError();
  }
}

const toRow = (r: any): AssetRow => ({ id: r.id, sha256: r.sha256, role: r.role, path: r.path, mime: r.mime, name: r.name });

// Stored by content hash like publish media, so a file never changes under a project that uses it.
export function saveAsset(db: Db, dir: string, bytes: Buffer, mime: string, role: AssetRole, name?: string): AssetRow {
  const ext = (role === "font" ? FONT_EXT : IMAGE_EXT)[mime];
  if (!ext) throw new UnsupportedImageError(mime || "This file type");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const existing = db.prepare("select * from studio_assets where sha256 = ? and role = ? and user_id = 'local'").get(sha256, role);
  if (existing) return toRow(existing);
  const path = join(dir, `${sha256}.${ext}`);
  if (!existsSync(path)) writeFileSync(path, bytes);
  const id = Number(
    db.prepare("insert into studio_assets (sha256, role, path, mime, name, created_at) values (?, ?, ?, ?, ?, ?)").run(sha256, role, path, mime, name ?? null, now()).lastInsertRowid,
  );
  return getAsset(db, id)!;
}

export function getAsset(db: Db, id: number): AssetRow | undefined {
  const r = db.prepare("select * from studio_assets where id = ? and user_id = 'local'").get(id);
  return r ? toRow(r) : undefined;
}
