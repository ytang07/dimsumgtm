import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readBlog } from "../../studio/library/blog";
import { ReadError } from "../../studio/library/errors";

const fx = (n: string) => readFileSync(new URL(`../fixtures/studio/${n}`, import.meta.url));
let server: Server;
let base = "";

beforeAll(async () => {
  const mk = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#3366cc" } }).png().toBuffer();
  const [big, icon] = [await mk(600, 400), await mk(16, 16)];
  server = createServer((req, res) => {
    const u = req.url ?? "";
    if (u === "/big.png") return void res.setHeader("content-type", "image/png").end(big);
    if (u === "/icon.png") return void res.setHeader("content-type", "image/png").end(icon);
    if (u === "/blog") return void res.setHeader("content-type", "text/html").end(fx("blog.html"));
    if (u === "/paywall") return void res.setHeader("content-type", "text/html").end(fx("paywall.html"));
    res.statusCode = 404;
    res.end("nope");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("readBlog", () => {
  it("reads title, metadata, sectioned paragraphs and large images", async () => {
    const r = await readBlog(`${base}/blog`);
    expect(r.kind).toBe("blog");
    expect(r.origin).toBe(`${base}/blog`);
    expect(r.title).toMatch(/Why Small Teams Ship/);
    expect(r.authors).toEqual(["Ada Writer"]);
    expect(r.publishedAt).toBe(Date.parse("2026-03-01T10:00:00Z"));
    expect(r.paragraphs.length).toBeGreaterThanOrEqual(3);
    expect(r.paragraphs.every((p) => p.section === "The setup")).toBe(true);
    expect(r.images).toHaveLength(1);
    expect(r.images[0].caption).toBe("Handoffs per team size");
    expect((await sharp(r.images[0].bytes).metadata()).width).toBe(600);
  }, 60_000);

  it("rejects a page with no article", async () => {
    await expect(readBlog(`${base}/paywall`)).rejects.toThrow(ReadError);
    await expect(readBlog(`${base}/paywall`)).rejects.toThrow(/couldn't find an article/i);
  }, 60_000);

  it("rejects a 404", async () => {
    await expect(readBlog(`${base}/missing`)).rejects.toThrow(/404/);
  }, 60_000);
});
