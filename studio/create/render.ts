import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, openBrowser, renderMedia, renderStill, selectComposition, type HeadlessBrowser } from "@remotion/renderer";
import { PDFDocument } from "pdf-lib";
import type { Motion } from "../style/motion";
import type { BrandKit, FontChoice } from "../style/store";
import type { DeckProps } from "../templates/Deck";
import type { FitReport } from "../templates/fit";
import type { SlideProps } from "../templates/Slide";
import type { PresetId, Slide } from "../types";
import { serveFiles } from "./assetServer";
import { PRESETS } from "./presets";

export type { FitReport };
export type RenderInput = {
  slides: Slide[];
  kit: BrandKit;
  preset: PresetId;
  outDir: string;
  scale?: number;
  resolveImage: (id: number) => string;
  resolveAsset: (id: number) => string;
};
export type RenderedSlide = { n: number; path: string; fit: FitReport };
export type RenderFn = (input: RenderInput) => Promise<RenderedSlide[]>;
export type AnimationInput = Omit<RenderInput, "scale"> & { motion: Motion; onProgress?: (share: number) => void };
export type AnimationResult = { mp4: string; gif: string; gifNote: string | null };
export type AnimateFn = (input: AnimationInput) => Promise<AnimationResult>;

const entryPoint = fileURLToPath(new URL("../templates/index.ts", import.meta.url));
const FIT_PREFIX = "STUDIO_FIT ";

let bundling: Promise<string> | null = null;
export function getBundle(): Promise<string> {
  bundling ??= bundle({ entryPoint }).catch((err) => {
    bundling = null; // let the next render try again
    throw err;
  });
  return bundling;
}

let browserReady: Promise<unknown> | null = null;
const ensureBrowserOnce = () =>
  (browserReady ??= ensureBrowser().catch((err) => {
    browserReady = null;
    throw new Error(`Couldn't get the render browser: ${(err as Error).message}`);
  }));

// Every local file the slides need, served under a stable key.
function collectFiles(input: RenderInput) {
  const files = new Map<string, string>();
  const add = (prefix: string, id: number, path: string) => {
    const key = `${prefix}-${id}${extname(path).toLowerCase()}`;
    files.set(key, path);
    return key;
  };
  const images = new Map<number, string>();
  for (const s of input.slides)
    if (s.layout === "figure" && s.figureImageId != null && !images.has(s.figureImageId)) images.set(s.figureImageId, add("image", s.figureImageId, input.resolveImage(s.figureImageId)));
  const asset = (id: number | null) => (id == null ? null : add("asset", id, input.resolveAsset(id)));
  const font = (f: FontChoice) => ("assetId" in f ? asset(f.assetId) : null);
  const { kit } = input;
  return { files, images, logo: asset(kit.logoAssetId), headshot: asset(kit.headshotAssetId), heading: font(kit.fonts.heading), body: font(kit.fonts.body) };
}

// Starts the file server and the browser, hands `fn` every slide's props, and closes both afterwards.
async function withSlides<T>(input: RenderInput, fn: (ctx: { serveUrl: string; browser: HeadlessBrowser; props: SlideProps[] }) => Promise<T>): Promise<T> {
  const preset = PRESETS[input.preset];
  mkdirSync(input.outDir, { recursive: true });
  const keys = collectFiles(input);
  const server = await serveFiles(keys.files);
  const url = (key: string | null | undefined) => (key ? `${server.base}/${key}` : null);
  let browser: HeadlessBrowser | null = null;
  try {
    const serveUrl = await getBundle();
    await ensureBrowserOnce();
    browser = await openBrowser("chrome");
    const brand: SlideProps["brand"] = {
      kit: input.kit,
      logoUrl: url(keys.logo),
      headshotUrl: url(keys.headshot),
      fontUrls: { heading: url(keys.heading) ?? undefined, body: url(keys.body) ?? undefined },
    };
    // Decided per slide, not by position, so re-rendering one slide keeps its frame.
    const props = input.slides.map((s): SlideProps => ({
      slide: { n: s.n, layout: s.layout, slots: s.slots, take: s.take },
      figureUrl: s.layout === "figure" && s.figureImageId != null ? url(keys.images.get(s.figureImageId)) : null,
      brand,
      preset: { width: preset.width, height: preset.height },
      isFirst: s.n === 1 || s.layout === "cover",
      isLast: s.layout === "closing",
    }));
    return await fn({ serveUrl, browser, props });
  } finally {
    await browser?.close({ silent: true }).catch(() => {});
    await server.close();
  }
}

export async function renderSlides(input: RenderInput): Promise<RenderedSlide[]> {
  return withSlides(input, async ({ serveUrl, browser, props }) => {
    const out: RenderedSlide[] = [];
    for (const p of props) {
      const inputProps = p as unknown as Record<string, unknown>;
      const composition = await selectComposition({ serveUrl, id: "Slide", inputProps, puppeteerInstance: browser });
      const path = join(input.outDir, `${input.preset}-${p.slide.n}.png`);
      let fit: FitReport | null = null;
      await renderStill({
        composition,
        serveUrl,
        inputProps,
        output: path,
        frame: 0,
        imageFormat: "png",
        scale: input.scale ?? 1,
        puppeteerInstance: browser,
        onBrowserLog: (log) => {
          if (log.text.startsWith(FIT_PREFIX)) fit = JSON.parse(log.text.slice(FIT_PREFIX.length)) as FitReport;
        },
      });
      if (!fit) throw new Error(`Slide ${p.slide.n} rendered but its template never reported whether the text fits.`);
      out.push({ n: p.slide.n, path, fit });
    }
    return out;
  });
}

export const MP4_FPS = 30;
// The GIF composition runs at 24 fps and keeps every 2nd frame: 12 fps.
const GIF_FPS = 24;
const GIF_EVERY = 2;
export const GIF_WIDTHS = [720, 540];
export const GIF_LIMIT = 15 * 1024 * 1024;
const MP4_SHARE = 0.8;

/**
 * Renders the whole deck as `<preset>.mp4` (h264, 30 fps, full size) and `<preset>.gif` (12 fps, about 720 px wide).
 * A GIF over 15 MB is made again at 540 px; if that's still over, it's kept with a note.
 */
export async function renderAnimation(input: AnimationInput, limit = GIF_LIMIT): Promise<AnimationResult> {
  const width = PRESETS[input.preset].width;
  return withSlides(input, async ({ serveUrl, browser, props }) => {
    const media = async (fps: number) => {
      const inputProps = { slides: props, motion: input.motion, fps } satisfies DeckProps as unknown as Record<string, unknown>;
      return { inputProps, composition: await selectComposition({ serveUrl, id: "Deck", inputProps, puppeteerInstance: browser }) };
    };
    const report = (from: number, span: number) => (p: { progress: number }) => input.onProgress?.(from + span * p.progress);

    const mp4 = join(input.outDir, `${input.preset}.mp4`);
    const video = await media(MP4_FPS);
    await renderMedia({ ...video, serveUrl, codec: "h264", outputLocation: mp4, puppeteerInstance: browser, onProgress: report(0, MP4_SHARE) });

    const gif = join(input.outDir, `${input.preset}.gif`);
    const still = await media(GIF_FPS);
    let size = 0;
    for (const [k, w] of GIF_WIDTHS.entries()) {
      const span = (1 - MP4_SHARE) / GIF_WIDTHS.length;
      rmSync(gif, { force: true });
      await renderMedia({
        ...still, serveUrl, codec: "gif", outputLocation: gif, puppeteerInstance: browser, everyNthFrame: GIF_EVERY, numberOfGifLoops: null,
        scale: Math.min(1, w / width), onProgress: report(MP4_SHARE + span * k, span),
      });
      size = statSync(gif).size;
      if (size <= limit) break;
    }
    input.onProgress?.(1);
    const gifNote = size > limit ? `GIF is ${(size / 1024 / 1024).toFixed(1)} MB, over the ${Math.round(limit / 1024 / 1024)} MB target.` : null;
    return { mp4, gif, gifNote };
  });
}

// One page per PNG, each page the image's pixel size in points, so the PDF matches the PNGs exactly.
export async function assemblePdf(pngPaths: string[], outPath: string): Promise<void> {
  const pdf = await PDFDocument.create();
  for (const p of pngPaths) {
    const img = await pdf.embedPng(readFileSync(p));
    pdf.addPage([img.width, img.height]).drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  writeFileSync(outPath, await pdf.save());
}
