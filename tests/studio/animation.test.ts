import { mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { getBundle, renderAnimation } from "../../studio/create/render";
import { DEFAULT_KIT, DEFAULT_MOTION } from "../../studio/style/store";
import type { SlideProps } from "../../studio/templates/Slide";
import { deckTiming } from "../../studio/templates/timing";
import type { Slide } from "../../studio/types";

const outDir = join(tmpdir(), "studio-animation-test");
const slide = (n: number, layout: Slide["layout"], slots: Record<string, unknown>): Slide => ({ n, layout, slots, figureImageId: null, take: null, claims: [], issues: [], changedInReview: false });
const slides = [slide(1, "cover", { hook: "Agents that check their own work" }), slide(2, "stat", { value: "34%", label: "gain on ALFWorld" })];
const noFiles = (id: number): string => {
  throw new Error(`unexpected lookup ${id}`);
};
const head = (path: string, n: number) => {
  const b = Buffer.alloc(n);
  readSync(openSync(path, "r"), b, 0, n, 0);
  return b;
};
const props = (s: Slide): SlideProps => ({
  slide: { n: s.n, layout: s.layout, slots: s.slots, take: s.take }, figureUrl: null,
  brand: { kit: DEFAULT_KIT, logoUrl: null, headshotUrl: null, fontUrls: {} }, preset: { width: 1080, height: 1080 }, isFirst: s.n === 1, isLast: false,
});

describe("Deck composition", () => {
  beforeAll(async () => {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    await getBundle();
  }, 180_000);

  it("lasts as long as the slide timing says and renders a frame inside slide 2", async () => {
    const serveUrl = await getBundle();
    const browser = await openBrowser("chrome");
    try {
      const inputProps = { slides: slides.map(props), motion: DEFAULT_MOTION, fps: 30 };
      const composition = await selectComposition({ serveUrl, id: "Deck", inputProps, puppeteerInstance: browser });
      const timing = deckTiming(slides, DEFAULT_MOTION, 30);
      expect(composition).toMatchObject({ durationInFrames: timing.total, width: 1080, height: 1080, fps: 30 });
      const output = join(outDir, "deck-frame.png");
      await renderStill({ composition, serveUrl, inputProps, output, frame: timing.slideFrames[0] + 30, imageFormat: "png", puppeteerInstance: browser });
      expect(await sharp(output).metadata()).toMatchObject({ width: 1080, height: 1080 });
    } finally {
      await browser.close({ silent: true });
    }
  }, 180_000);

  it("shows the opening slide fully on frame 0, so the thumbnail isn't blank", async () => {
    const serveUrl = await getBundle();
    const browser = await openBrowser("chrome");
    try {
      const inputProps = { slides: slides.map(props), motion: DEFAULT_MOTION, fps: 30 };
      const composition = await selectComposition({ serveUrl, id: "Deck", inputProps, puppeteerInstance: browser });
      const first = join(outDir, "deck-0.png");
      const settled = join(outDir, "deck-40.png");
      for (const [frame, output] of [[0, first], [40, settled]] as const) await renderStill({ composition, serveUrl, inputProps, output, frame, imageFormat: "png", puppeteerInstance: browser });
      const [a, b] = await Promise.all([first, settled].map((p) => sharp(p).raw().toBuffer()));
      expect(a.equals(b)).toBe(true);
    } finally {
      await browser.close({ silent: true });
    }
  }, 180_000);

  it("renders an MP4 and a looping GIF under the size limit", async () => {
    const seen: number[] = [];
    const r = await renderAnimation({ slides, kit: DEFAULT_KIT, preset: "square", outDir, resolveImage: noFiles, resolveAsset: noFiles, motion: { ...DEFAULT_MOTION, speed: "fast" }, onProgress: (p) => seen.push(p) });
    expect(r.mp4).toBe(join(outDir, "square.mp4"));
    expect(head(r.mp4, 8).subarray(4, 8).toString()).toBe("ftyp");
    expect(head(r.gif, 6).toString()).toBe("GIF89a");
    expect(await sharp(r.gif).metadata()).toMatchObject({ width: 720, height: 720 });
    expect(statSync(r.gif).size).toBeLessThan(15 * 1024 * 1024);
    expect(r.gifNote).toBeNull();
    expect(seen.at(-1)).toBe(1);
    expect(seen.every((p, i) => i === 0 || p >= seen[i - 1])).toBe(true);
  }, 300_000);

  it("falls back to a smaller GIF, then keeps it with a note", async () => {
    const r = await renderAnimation({ slides: slides.slice(0, 1), kit: DEFAULT_KIT, preset: "landscape", outDir: join(outDir, "big"), resolveImage: noFiles, resolveAsset: noFiles, motion: { ...DEFAULT_MOTION, speed: "fast", transition: "none" } }, 1000);
    expect(await sharp(r.gif).metadata()).toMatchObject({ width: 540 });
    expect(r.gifNote).toMatch(/^GIF is .* MB, over the 0 MB target\.$/);
  }, 300_000);
});
