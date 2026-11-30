import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { assemblePdf, getBundle, renderSlides } from "../../studio/create/render";
import { serveFiles } from "../../studio/create/assetServer";
import { DEFAULT_KIT } from "../../studio/style/store";
import type { Slide } from "../../studio/types";

const outDir = join(tmpdir(), "studio-render-test");
const slide = (n: number, layout: Slide["layout"], slots: Record<string, unknown>, extra: Partial<Slide> = {}): Slide => ({
  n, layout, slots, figureImageId: null, take: null, claims: [], issues: [], changedInReview: false, ...extra,
});
const cover = slide(1, "cover", { hook: "Small models now beat big ones at math", subhook: "What changed in 2026, in five slides" });
const point = (body: string, take: string | null = null) => slide(2, "point", { heading: "Why it matters", body }, { take });
const noFiles = (id: number): string => {
  throw new Error(`unexpected lookup ${id}`);
};
const base = { kit: { ...DEFAULT_KIT, handles: ["@yujian"] }, outDir, resolveImage: noFiles, resolveAsset: noFiles };

describe("serveFiles", () => {
  it("serves mapped files with a content type and CORS", async () => {
    mkdirSync(outDir, { recursive: true });
    const p = join(outDir, "dot.png");
    await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toFile(p);
    const srv = await serveFiles(new Map([["a.png", p]]));
    try {
      const r = await fetch(`${srv.base}/a.png`);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
      expect(Buffer.from(await r.arrayBuffer())).toEqual(readFileSync(p));
      expect((await fetch(`${srv.base}/nope.png`)).status).toBe(404);
      expect((await fetch(`${srv.base}/%E0%A4%A`)).status).toBe(400);
      expect((await fetch(`${srv.base}/a.png`)).status).toBe(200);
    } finally {
      await srv.close();
    }
  });
});

describe("renderSlides", () => {
  beforeAll(async () => {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    await getBundle();
  }, 180_000);

  it("renders a cover at the preset size", async () => {
    const [r] = await renderSlides({ ...base, slides: [cover], preset: "carousel-4x5" });
    expect(r.path).toBe(join(outDir, "carousel-4x5-1.png"));
    expect(await sharp(r.path).metadata()).toMatchObject({ width: 1080, height: 1350 });
    expect(r.fit.overflow).toEqual([]);
  }, 180_000);

  it("reports overflow for text that cannot fit", async () => {
    const [ok, bad] = await renderSlides({
      ...base,
      slides: [point("Most of the gain came from better training data, not a bigger model.", "This is the part people keep missing."), { ...point("word ".repeat(400)), n: 3 }],
      preset: "carousel-4x5",
    });
    expect(ok.fit).toEqual({ overflow: [], shrunk: [], figureTooSmall: false, contentShare: null });
    expect(bad.fit.overflow).toContain("body");
    expect(bad.fit.shrunk).toContain("body");
  }, 180_000);

  it("measures how much of the slide a comparison fills", async () => {
    const short = slide(3, "comparison", { heading: "Split verdict.", left: { label: "FEVER", text: "ReAct 60.9" }, right: { label: "HotPotQA", text: "CoT 29.4" } });
    const long = slide(4, "comparison", {
      heading: "Where each method wins, and why the gap matters for anyone building agents today",
      left: { label: "FEVER", text: "ReAct reaches 60.9 accuracy because each claim is checked against retrieved evidence before the model answers. ".repeat(3) },
      right: { label: "HotPotQA", text: "Chain-of-thought edges ahead at 29.4 because multi-hop questions reward long internal reasoning over lookups. ".repeat(3) },
    });
    const [a, b] = await renderSlides({ ...base, slides: [short, long], preset: "carousel-4x5", scale: 0.4 });
    expect(a.fit.contentShare).toBeLessThan(0.6);
    expect(b.fit.contentShare).toBeGreaterThanOrEqual(0.6);
    const [c] = await renderSlides({ ...base, slides: [cover], preset: "carousel-4x5", scale: 0.4 });
    expect(c.fit.contentShare).toBeNull();
  }, 180_000);

  it("renders a 2×2 grid without overflow at 4:5 and 3:4", async () => {
    const cells = ["Reason", "Act", "Observe", "Repeat"].map((label) => ({ label, text: `${label} is one step of the loop the agent runs on every turn.` }));
    const g = slide(5, "grid", { heading: "The ReAct loop in four parts", cells });
    for (const preset of ["carousel-4x5", "carousel-3x4"] as const) {
      const [r] = await renderSlides({ ...base, slides: [g], preset, scale: 0.4 });
      expect(r.fit.overflow).toEqual([]);
    }
  }, 180_000);

  it("puts Yujian's face on the cover, large, when a headshot is uploaded", async () => {
    const face = join(outDir, "face.png");
    await sharp({ create: { width: 400, height: 400, channels: 3, background: { r: 230, g: 20, b: 120 } } }).png().toFile(face);
    const red = async (path: string) => {
      const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
      let k = 0;
      for (let i = 0; i < data.length; i += info.channels) if (Math.abs(data[i] - 230) < 12 && data[i + 1] < 40 && Math.abs(data[i + 2] - 120) < 12) k++;
      return k / (info.width * info.height);
    };
    for (const preset of ["carousel-4x5", "carousel-3x4"] as const) {
      const [withFace] = await renderSlides({ ...base, kit: { ...base.kit, headshotAssetId: 9 }, resolveAsset: (id) => (id === 9 ? face : noFiles(id)), slides: [cover], preset, scale: 0.4, outDir: join(outDir, "face") });
      // A circle 38% of the width across: about 11% of a 4:5 slide's area.
      expect(await red(withFace.path)).toBeGreaterThan(0.07);
      expect(withFace.fit.overflow).toEqual([]);
    }
    const [noFace] = await renderSlides({ ...base, slides: [cover], preset: "carousel-4x5", scale: 0.4, outDir: join(outDir, "noface") });
    expect(await red(noFace.path)).toBe(0);
  }, 180_000);

  it("renders previews at 0.4 scale", async () => {
    const [r] = await renderSlides({ ...base, slides: [cover], preset: "square", scale: 0.4 });
    expect(await sharp(r.path).metadata()).toMatchObject({ width: 432, height: 432 });
  }, 180_000);

  it("flags a figure that is too small", async () => {
    const img = join(outDir, "tiny-figure.png");
    await sharp({ create: { width: 320, height: 200, channels: 3, background: "lightblue" } }).png().toFile(img);
    const s = slide(4, "figure", { heading: "The benchmark", caption: "Accuracy by model size." }, { figureImageId: 7 });
    const [r] = await renderSlides({ ...base, slides: [s], preset: "landscape", resolveImage: (id) => (id === 7 ? img : noFiles(id)) });
    expect(await sharp(r.path).metadata()).toMatchObject({ width: 1600, height: 900 });
    expect(r.fit.figureTooSmall).toBe(true);
  }, 180_000);

  it("fails a slide whose figure can't load", async () => {
    const s = slide(5, "figure", { caption: "Missing." }, { figureImageId: 8 });
    await expect(renderSlides({ ...base, slides: [s], preset: "square", scale: 0.4, resolveImage: () => join(outDir, "gone.png") })).rejects.toThrow(/Figure image failed to load/);
  }, 180_000);

  it("assembles a PDF with one page per slide", async () => {
    const rs = await renderSlides({ ...base, slides: [cover, slide(2, "closing", { cta: "Follow for more", credits: "Sources: Doe et al., 2026" })], preset: "carousel-4x5", scale: 0.4, outDir: join(outDir, "pdf") });
    const pdfPath = join(outDir, "deck.pdf");
    await assemblePdf(rs.map((r) => r.path), pdfPath);
    const pdf = await PDFDocument.load(readFileSync(pdfPath));
    expect(pdf.getPageCount()).toBe(2);
    expect(pdf.getPage(0).getSize()).toEqual({ width: 432, height: 540 });
  }, 180_000);
});
