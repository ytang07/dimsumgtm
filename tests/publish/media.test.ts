import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { getMedia, saveMedia, UnsupportedMediaError } from "../../server/publish/media";
import { tempDb } from "../helpers/db";

import { PNG } from "../helpers/media";

describe("saveMedia", () => {
  it("stores each file once by content and records its kind", () => {
    const db = tempDb();
    const dir = mkdtempSync(join(tmpdir(), "ah-media-"));
    const a = saveMedia(db, dir, PNG, "image/png", "a.png");
    const b = saveMedia(db, dir, PNG, "image/png", "copy.png");
    expect(b.id).toBe(a.id);
    expect(a).toMatchObject({ kind: "image", mime: "image/png", bytes: PNG.length, name: "a.png" });
    expect(readdirSync(dir)).toEqual([`${a.sha256}.png`]);
    expect(existsSync(getMedia(db, a.id)!.path)).toBe(true);
  });

  it("knows videos and PDFs, and refuses other types", () => {
    const db = tempDb();
    const dir = mkdtempSync(join(tmpdir(), "ah-media-"));
    expect(saveMedia(db, dir, Buffer.from("v1"), "video/mp4").kind).toBe("video");
    expect(saveMedia(db, dir, Buffer.from("v2"), "video/quicktime").kind).toBe("video");
    expect(saveMedia(db, dir, Buffer.from("%PDF"), "application/pdf").kind).toBe("pdf");
    expect(() => saveMedia(db, dir, Buffer.from("x"), "text/plain")).toThrow(UnsupportedMediaError);
  });
});
