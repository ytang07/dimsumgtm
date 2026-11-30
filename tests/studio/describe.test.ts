import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { describeImages } from "../../studio/library/describe";
import type { SourceImage } from "../../studio/types";
import { call, scriptedProvider } from "../helpers/scripted-provider";

const img = async (id: number, w: number): Promise<SourceImage> => {
  const path = join(mkdtempSync(join(tmpdir(), "img-")), `${id}.png`);
  await sharp({ create: { width: w, height: 10, channels: 3, background: "#fff" } }).png().toFile(path);
  return { id, sourceId: 1, n: id, path, width: w, height: 10, caption: null, description: null, slideWorthy: false };
};

describe("describeImages", () => {
  it("keeps only ids in the batch and sends one PNG part per image", async () => {
    const images = [await img(1, 50), await img(2, 3000)];
    const p = scriptedProvider([[call("describe_images", { images: [{ imageId: 1, description: "A chart", slideWorthy: true }, { imageId: 99, description: "x", slideWorthy: false }] })]]);
    const out = await describeImages(p, images, "Post");
    expect([...out.keys()]).toEqual([1]);
    expect(out.get(1)).toEqual({ description: "A chart", slideWorthy: true });
    expect(p.requests[0].forceTool).toBe("describe_images");
    const parts = p.requests[0].messages[0].role === "user" ? p.requests[0].messages[0].content : [];
    const pics = parts.filter((x) => x.type === "image");
    expect(pics).toHaveLength(2);
    const big = pics[1].type === "image" ? Buffer.from(pics[1].base64, "base64") : Buffer.alloc(0);
    expect((await sharp(big).metadata()).width).toBe(1600);
  });
  it("batches by six", async () => {
    const images = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((i) => img(i, 10)));
    const p = scriptedProvider([[call("describe_images", { images: [] })]]);
    await describeImages(p, images, "Post");
    expect(p.requests).toHaveLength(2);
  });
  it("retries once on bad args, then fails", async () => {
    const p = scriptedProvider([[call("describe_images", { nope: 1 })]]);
    await expect(describeImages(p, [await img(1, 10)], "Post")).rejects.toThrow(/describe/i);
    expect(p.requests).toHaveLength(2);
  });
  it("skips an unreadable image and describes the rest", async () => {
    const bad = await img(1, 10);
    writeFileSync(bad.path, "not a png");
    const good = await img(2, 10);
    const p = scriptedProvider([[call("describe_images", { images: [{ imageId: 1, description: "x", slideWorthy: true }, { imageId: 2, description: "Good", slideWorthy: true }] })]]);
    const out = await describeImages(p, [bad, good], "Post");
    expect([...out.keys()]).toEqual([2]);
  });
});
