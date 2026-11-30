import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readBlog } from "../../studio/library/blog";
import { ReadError } from "../../studio/library/errors";

const fx = (n: string) => readFileSync(new URL(`../fixtures/studio/${n}`, import.meta.url));
// Plenty of text, but all of it in highlighted code and a data table: no heading, paragraph, list item or quote.
const line = "const shipped = await team.release(nextVersion, { notes: changelog });";
const NO_PARAGRAPHS = `<!doctype html><html><head><title>Code dump</title></head><body><article><h1>Code dump</h1>
<pre><code>${Array.from({ length: 6 }, () => `<span class="tok">${line}</span>`).join("\n")}</code></pre>
<table><thead><tr><th>Version</th><th>Date</th><th>Notes</th></tr></thead><tbody>
${Array.from({ length: 6 }, (_, i) => `<tr><td>1.${i}</td><td>2026-0${i + 1}-01</td><td>Fixes</td></tr>`).join("")}</tbody></table></article></body></html>`;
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
    if (u === "/no-paragraphs") return void res.setHeader("content-type", "text/html").end(NO_PARAGRAPHS);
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

  it("rejects a page whose text has no paragraphs", async () => {
    await expect(readBlog(`${base}/no-paragraphs`)).rejects.toThrow(new ReadError("Couldn't find an article on this page. It may need a sign-in."));
  }, 60_000);

  it("rejects a 404", async () => {
    await expect(readBlog(`${base}/missing`)).rejects.toThrow(/404/);
  }, 60_000);
});
