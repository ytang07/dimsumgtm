import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, openBrowser, renderStill, selectComposition, type HeadlessBrowser } from "@remotion/renderer";
import { PDFDocument } from "pdf-lib";
import type { BrandKit, FontChoice } from "../style/store";
import type { FitReport } from "../templates/fit";
import type { OnePagerProps } from "../templates/OnePager";
import type { SlideProps } from "../templates/Slide";
import type { Infographic, PresetId, Slide } from "../types";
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
async function withSlides<T>(input: RenderInput, fn: (ctx: { serveUrl: string; browser: HeadlessBrowser; props: SlideProps[]; brand: SlideProps["brand"] }) => Promise<T>): Promise<T> {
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
    return await fn({ serveUrl, browser, props, brand });
  } finally {
    await browser?.close({ silent: true }).catch(() => {});
    await server.close();
  }
}

// Renders one still and reads the fit report its template prints.
async function still(ctx: { serveUrl: string; browser: HeadlessBrowser }, id: string, inputProps: Record<string, unknown>, output: string, scale: number, what: string): Promise<FitReport> {
  const composition = await selectComposition({ serveUrl: ctx.serveUrl, id, inputProps, puppeteerInstance: ctx.browser });
  let fit: FitReport | null = null;
  await renderStill({
    composition,
    serveUrl: ctx.serveUrl,
    inputProps,
    output,
    frame: 0,
    imageFormat: "png",
    scale,
    puppeteerInstance: ctx.browser,
    onBrowserLog: (log) => {
      if (log.text.startsWith(FIT_PREFIX)) fit = JSON.parse(log.text.slice(FIT_PREFIX.length)) as FitReport;
    },
  });
  if (!fit) throw new Error(`${what} rendered but its template never reported whether the text fits.`);
  return fit;
}

export async function renderSlides(input: RenderInput): Promise<RenderedSlide[]> {
  return withSlides(input, async (ctx) => {
    const out: RenderedSlide[] = [];
    for (const p of ctx.props) {
      const path = join(input.outDir, `${input.preset}-${p.slide.n}.png`);
      const fit = await still(ctx, "Slide", p as unknown as Record<string, unknown>, path, input.scale ?? 1, `Slide ${p.slide.n}`);
      out.push({ n: p.slide.n, path, fit });
    }
    return out;
  });
}

export type InfographicInput = Pick<RenderInput, "kit" | "preset" | "outDir" | "scale" | "resolveAsset"> & { info: Infographic };
export type InfographicFn = (input: InfographicInput) => Promise<{ path: string; fit: FitReport }>;

// The one-page infographic at one preset, as `<preset>-infographic.png`.
export const renderInfographic: InfographicFn = (input) =>
  withSlides({ ...input, slides: [], resolveImage: (id) => { throw new Error(`The infographic has no figure ${id}.`); } }, async (ctx) => {
    const { title, subtitle, points, stat, take, credits } = input.info;
    const props: OnePagerProps = { info: { title, subtitle, points, stat, take, credits }, brand: ctx.brand, preset: { width: PRESETS[input.preset].width, height: PRESETS[input.preset].height } };
    const path = join(input.outDir, `${input.preset}-infographic.png`);
    return { path, fit: await still(ctx, "OnePager", props as unknown as Record<string, unknown>, path, input.scale ?? 1, "The infographic") };
  });

// One page per PNG, each page the image's pixel size in points, so the PDF matches the PNGs exactly.
export async function assemblePdf(pngPaths: string[], outPath: string): Promise<void> {
  const pdf = await PDFDocument.create();
  for (const p of pngPaths) {
    const img = await pdf.embedPng(readFileSync(p));
    pdf.addPage([img.width, img.height]).drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
  }
  writeFileSync(outPath, await pdf.save());
}
