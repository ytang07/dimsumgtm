import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { PDFDocument, StandardFonts } from "pdf-lib";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parseArxivId, readArxiv } from "../../studio/library/arxiv";
import { ReadError } from "../../studio/library/errors";

const fixture = (n: string) => readFileSync(new URL(`../fixtures/studio/${n}`, import.meta.url));
const png = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#336699" } }).png().toBuffer();

async function makePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p = doc.addPage([600, 800]);
  p.drawText("Agents can verify their own work before they answer.", { x: 50, y: 700, size: 12, font });
  return Buffer.from(await doc.save());
}

let server: Server;
let base: string;
let figure: Buffer, tiny: Buffer, pdf: Buffer;

beforeAll(async () => {
  [figure, tiny, pdf] = [await png(640, 400), await png(50, 50), await makePdf()];
  server = createServer((req, res) => {
    const url = req.url ?? "";
    const send = (type: string, body: Buffer | string, status = 200) => { res.writeHead(status, { "content-type": type }); res.end(body); };
    if (url.startsWith("/api/query")) {
      if (url.includes("id_list=2611.01234") || url.includes("id_list=2611.99999") || url.includes("id_list=2611.88888") || url.includes("id_list=2611.77777")) return send("application/atom+xml", fixture("arxiv-atom.xml"));
      return send("application/atom+xml", '<feed xmlns="http://www.w3.org/2005/Atom"></feed>');
    }
    if (url === "/html/2611.01234") return send("text/html", fixture("arxiv-html.html"));
    if (url === "/figs/fig1.png") return send("image/png", figure);
    if (url === "/figs/tiny.png") return send("image/png", tiny);
    if (url === "/html/2611.77777") return send("text/html", '<html><body><section class="ltx_section"><div class="ltx_para"><p class="ltx_p">Agents reason and act.</p></div><figure class="ltx_figure"><object type="image/svg+xml" data="figs/teaser.svg"></object><figcaption class="ltx_caption">Figure 1: Teaser.</figcaption></figure></section></body></html>');
    if (url === "/html/figs/teaser.svg") return send("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400"><rect width="600" height="400" fill="#369"/></svg>');
    if (url === "/html/2611.88888") return send("text/html", "<html><body><p>Conversion failed.</p></body></html>");
    if (url === "/pdf/2611.99999" || url === "/pdf/2611.88888") return send("application/pdf", pdf);
    send("text/plain", "not found", 404);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("parseArxivId", () => {
  it.each([
    ["https://arxiv.org/abs/2611.01234v2", "2611.01234"],
    ["https://arxiv.org/pdf/2611.01234.pdf", "2611.01234"],
    ["https://www.arxiv.org/pdf/2611.01234v3", "2611.01234"],
    ["https://arxiv.org/html/2611.01234v1", "2611.01234"],
    ["https://arxiv.org/abs/cs/0112017", "cs/0112017"],
    ["https://arxiv.org/abs/2611.01234/", "2611.01234"],
    ["https://arxiv.org/html/2611.01234v1/", "2611.01234"],
    ["https://example.com/x", null],
    ["https://example.com/abs/2611.01234", null],
    ["not a url", null],
  ])("parses %s", (u, id) => expect(parseArxivId(u)).toBe(id));
});

describe("readArxiv", () => {
  it("reads the HTML version with Atom metadata", async () => {
    const r = await readArxiv("2611.01234", { base, apiBase: base });
    expect(r).toMatchObject({ kind: "arxiv", origin: "https://arxiv.org/abs/2611.01234", title: "Agents That Check Their Own Work", authors: ["Ada Lovelace", "Alan Turing"], publishedAt: Date.parse("2026-11-03T17:59:59Z") });
    expect(r.paragraphs).toEqual([
      { section: "1 Introduction", text: "Agents can verify their own work before they answer." },
      { section: "1 Introduction", text: "This makes them slower but more reliable." },
      { section: "2 Results", text: "Checking cut mistakes by half across every task." },
    ]);
    expect(r.images).toHaveLength(1); // the 50x50 one is skipped
    expect(r.images[0].caption).toMatch(/^Figure 1/);
  });
  it("reads figures embedded as <object data> SVGs", async () => {
    const r = await readArxiv("2611.77777", { base: base, apiBase: base });
    expect(r.images).toHaveLength(1);
    expect(r.images[0].caption).toMatch(/^Figure 1/);
  });
  it("falls back to the PDF when there is no HTML version", async () => {
    const r = await readArxiv("2611.99999", { base, apiBase: base });
    expect(r).toMatchObject({ kind: "arxiv", origin: "https://arxiv.org/abs/2611.99999", authors: ["Ada Lovelace", "Alan Turing"] });
    expect(r.paragraphs.length).toBeGreaterThan(0);
  });
  it("falls back to the PDF when the HTML version has no paragraphs", async () => {
    const r = await readArxiv("2611.88888", { base, apiBase: base });
    expect(r).toMatchObject({ kind: "arxiv", origin: "https://arxiv.org/abs/2611.88888" });
    expect(r.paragraphs.map((p) => p.text).join(" ")).toMatch(/verify their own work/);
  });
  it("rejects an id arXiv doesn't know", async () => {
    await expect(readArxiv("2611.00000", { base, apiBase: base })).rejects.toThrow(new ReadError("arXiv has no paper with id 2611.00000."));
  });
});
