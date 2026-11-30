import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { getAsset, saveAsset, toPng, UnsupportedImageError } from "../../studio/assets";
import { tempDb } from "../helpers/db";

const dir = () => mkdtempSync(join(tmpdir(), "assets-"));

describe("toPng", () => {
  it("converts a JPEG to PNG and reports its size", async () => {
    const jpg = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#f00" } }).jpeg().toBuffer();
    const { png, width, height } = await toPng(jpg);
    expect(png.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect([width, height]).toEqual([40, 20]);
  });
  it("converts an SVG", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10"><rect width="30" height="10"/></svg>');
    const { png, width } = await toPng(svg);
    expect(png.subarray(0, 4).toString("hex")).toBe("89504e47");
    expect(width).toBe(30);
  });
  it("rejects what isn't an image", async () => {
    await expect(toPng(Buffer.from("hello"))).rejects.toBeInstanceOf(UnsupportedImageError);
  });
});

describe("saveAsset", () => {
  it("stores by content hash and dedupes", () => {
    const db = tempDb(), d = dir();
    const bytes = Buffer.from("logo-bytes");
    const a = saveAsset(db, d, bytes, "image/png", "logo", "Logo");
    const b = saveAsset(db, d, bytes, "image/png", "logo");
    expect(b.id).toBe(a.id);
    expect(readdirSync(d)).toEqual([`${a.sha256}.png`]);
    expect(a.path).toBe(join(d, `${a.sha256}.png`));
    expect(getAsset(db, a.id)).toEqual(a);
    expect(getAsset(db, 999)).toBeUndefined();
  });
  it("accepts the image and font mimes for their roles", () => {
    const db = tempDb(), d = dir();
    const exts: [string, "logo" | "headshot" | "font", string][] = [
      ["image/png", "logo", "png"], ["image/jpeg", "headshot", "jpg"], ["image/webp", "logo", "webp"], ["image/svg+xml", "headshot", "svg"],
      ["font/ttf", "font", "ttf"], ["font/otf", "font", "otf"], ["font/woff2", "font", "woff2"],
    ];
    exts.forEach(([mime, role, ext], i) => expect(saveAsset(db, d, Buffer.from(`b${i}`), mime, role).path.endsWith(`.${ext}`)).toBe(true));
  });
  it("rejects a mime that doesn't fit the role", () => {
    const db = tempDb(), d = dir();
    expect(() => saveAsset(db, d, Buffer.from("x"), "font/ttf", "logo")).toThrow(UnsupportedImageError);
    expect(() => saveAsset(db, d, Buffer.from("x"), "image/png", "font")).toThrow(UnsupportedImageError);
    expect(() => saveAsset(db, d, Buffer.from("x"), "text/plain", "logo")).toThrow(UnsupportedImageError);
  });
});
