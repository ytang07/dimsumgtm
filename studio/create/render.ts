import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle } from "@remotion/bundler";
import { ensureBrowser, openBrowser, renderMedia, renderStill, selectComposition, type HeadlessBrowser } from "@remotion/renderer";
import { PDFDocument } from "pdf-lib";
import type { BrandKit, FontChoice } from "../style/store";
import type { FitReport } from "../templates/fit";
import type { Motion } from "../style/motion";
import type { DiagramVideoProps } from "../templates/diagram/DiagramVideo";
import type { OnePagerProps } from "../templates/OnePager";
import type { SlideProps } from "../templates/Slide";
import type { Diagram, Infographic, PresetId, Slide } from "../types";
import { layoutDiagram } from "./layout";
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
  // More local files to serve to the page (narration audio), by key.
  files?: Map<string, string>;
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
async function withSlides<T>(input: RenderInput, fn: (ctx: { serveUrl: string; browser: HeadlessBrowser; props: SlideProps[]; brand: SlideProps["brand"]; url: (key: string) => string }) => Promise<T>): Promise<T> {
  const preset = PRESETS[input.preset];
  mkdirSync(input.outDir, { recursive: true });
  const keys = collectFiles(input);
  for (const [k, path] of input.files ?? []) keys.files.set(k, path);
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
    return await fn({ serveUrl, browser, props, brand, url: (key) => `${server.base}/${key}` });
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

export type DiagramInput = Pick<RenderInput, "kit" | "preset" | "outDir" | "resolveAsset"> & { diagrams: Diagram[]; notes: (string | null)[]; motion: Motion };
export type DiagramVideoResult = { mp4: string; gif: string | null; gifNote: string | null; mp3: string | null; frames: number };
export type DiagramVideoFn = (input: DiagramInput & { onProgress?: (share: number) => void; gif: boolean; mp3?: boolean; name?: string }, gifLimit?: number) => Promise<DiagramVideoResult>;
export type DiagramDeckInput = Pick<RenderInput, "kit" | "preset" | "outDir" | "resolveAsset"> & { diagram: Diagram; note: string | null; credits: string | null; motion: Motion };
export type DiagramDeckFn = (input: DiagramDeckInput) => Promise<string[]>;
export type DiagramStillsFn = (input: DiagramInput) => Promise<string[]>;

export const MP4_FPS = 30;
// The GIF plays at 24 fps keeping every 2nd frame: 12 fps.
const GIF_FPS = 24;
const GIF_EVERY = 2;
export const GIF_WIDTHS = [720, 540];
export const GIF_LIMIT = 15 * 1024 * 1024;
const MP4_SHARE = 0.8;

// The diagrams laid out for this preset's frame, with what the brand needs, as DiagramVideo props.
// A voice plays only when it matches the diagram's current lines: one recording per line, each saying exactly that line.
const currentLines = (d: Diagram) => [d.narration.intro, ...d.narration.steps, d.narration.outro];
export const voiceMatches = (d: Diagram) => !!d.voice && d.voice.segments.length === d.steps.length + 2 && d.voice.segments.every((x, i) => x.text === currentLines(d)[i]);

// The narration lines' audio, served to the page under stable keys.
const voiceFiles = (diagrams: Diagram[]) => new Map(diagrams.flatMap((d) => (d.voice?.segments ?? []).flatMap((x, i) => (x.file ? [[`voice-${d.n}-${i}${extname(x.file)}`, x.file] as [string, string]] : []))));

async function videoProps(input: DiagramInput, brand: SlideProps["brand"], extra: Pick<DiagramVideoProps, "fps" | "outro" | "still" | "credits">, only?: number[], url?: (key: string) => string): Promise<DiagramVideoProps> {
  const size = { width: PRESETS[input.preset].width, height: PRESETS[input.preset].height };
  const audio = (d: Diagram) => (url && voiceMatches(d) ? d.voice!.segments.map((x, i) => (x.file ? url(`voice-${d.n}-${i}${extname(x.file)}`) : null)) : null);
  const picked = (only ?? input.diagrams.map((_, i) => i)).map((i) => ({ d: input.diagrams[i], note: input.notes[i] ?? null, audio: audio(input.diagrams[i]) }));
  const diagrams = await Promise.all(picked.map(async (x) => ({ ...x, laid: await layoutDiagram(x.d, size) })));
  return { diagrams, brand, preset: size, motion: input.motion, ...extra };
}

const noFigures = (id: number): string => {
  throw new Error(`The diagrams have no figure ${id}.`);
};

/**
 * Renders the diagrams as `<preset>.mp4` (h264, 30 fps, with the outro) and, when asked, `<preset>.gif` of the first diagram alone
 * (12 fps, 720 px wide; one over the limit is made again at 540 px, then kept with a note).
 */
export const renderDiagramVideo: DiagramVideoFn = (input, gifLimit = GIF_LIMIT) =>
  withSlides({ ...input, slides: [], resolveImage: noFigures, files: voiceFiles(input.diagrams) }, async ({ serveUrl, browser, brand, url }) => {
    const report = (from: number, span: number) => (p: { progress: number }) => input.onProgress?.(from + span * p.progress);
    const media = async (props: DiagramVideoProps) => {
      const inputProps = props as unknown as Record<string, unknown>;
      return { inputProps, composition: await selectComposition({ serveUrl, id: "DiagramVideo", inputProps, puppeteerInstance: browser }) };
    };
    const mp4 = join(input.outDir, `${input.name ?? input.preset}.mp4`);
    const video = await media(await videoProps(input, brand, { fps: MP4_FPS, outro: true }, undefined, url));
    await renderMedia({ ...video, serveUrl, codec: "h264", outputLocation: mp4, puppeteerInstance: browser, onProgress: report(0, input.gif ? MP4_SHARE : 1) });
    // The narration on its own: the same video's sound, without the outro card.
    let mp3: string | null = null;
    if (input.mp3 && input.diagrams.some((d) => voiceMatches(d) && d.voice!.segments.some((x) => x.file))) {
      mp3 = join(input.outDir, `${input.name ?? input.preset}.mp3`);
      const sound = await media(await videoProps(input, brand, { fps: MP4_FPS, outro: false }, undefined, url));
      await renderMedia({ ...sound, serveUrl, codec: "mp3", outputLocation: mp3, puppeteerInstance: browser });
    }

    let gif: string | null = null;
    let size = 0;
    if (input.gif && input.diagrams.length) {
      gif = join(input.outDir, `${input.name ?? input.preset}.gif`);
      const loop = await media(await videoProps(input, brand, { fps: GIF_FPS, outro: false }, [0]));
      const width = PRESETS[input.preset].width;
      for (const [k, w] of GIF_WIDTHS.entries()) {
        const span = (1 - MP4_SHARE) / GIF_WIDTHS.length;
        rmSync(gif, { force: true });
        await renderMedia({
          ...loop, serveUrl, codec: "gif", outputLocation: gif, puppeteerInstance: browser, everyNthFrame: GIF_EVERY, numberOfGifLoops: null,
          scale: Math.min(1, w / width), onProgress: report(MP4_SHARE + span * k, span),
        });
        size = statSync(gif).size;
        if (size <= gifLimit) break;
      }
    }
    input.onProgress?.(1);
    const gifNote = gif && size > gifLimit ? `GIF is ${(size / 1024 / 1024).toFixed(1)} MB, over the ${Math.round(gifLimit / 1024 / 1024)} MB target.` : null;
    return { mp4, gif, gifNote, mp3, frames: video.composition.durationInFrames };
  });

// Each diagram finished, as `<preset>-diagram-<n>.png`: for the visual check and check-in 3.
export const renderDiagramStills: DiagramStillsFn = (input) =>
  withSlides({ ...input, slides: [], resolveImage: noFigures }, async ({ serveUrl, browser, brand }) => {
    const out: string[] = [];
    for (const [i, d] of input.diagrams.entries()) {
      const props = await videoProps(input, brand, { fps: MP4_FPS, outro: false, still: { index: 0 } }, [i]);
      const inputProps = props as unknown as Record<string, unknown>;
      const composition = await selectComposition({ serveUrl, id: "DiagramVideo", inputProps, puppeteerInstance: browser });
      const output = join(input.outDir, `${input.preset}-diagram-${d.n}.png`);
      await renderStill({ composition, serveUrl, inputProps, output, frame: 0, imageFormat: "png", puppeteerInstance: browser });
      out.push(output);
    }
    return out;
  });

/** A diagram's post at one size: its cover, one slide per step building it up, and its closing, as `<preset>-diagram-<n>-<i>.png`. */
export const renderDiagramDeck: DiagramDeckFn = (input) =>
  withSlides({ ...input, slides: [], resolveImage: noFigures }, async ({ serveUrl, browser, brand }) => {
    const base = { diagrams: [input.diagram], notes: [input.note], kit: input.kit, preset: input.preset, outDir: input.outDir, motion: input.motion, resolveAsset: input.resolveAsset };
    const parts: NonNullable<DiagramVideoProps["still"]>[] = [{ index: 0, part: "cover" }, ...input.diagram.steps.map((_, k) => ({ index: 0, part: "step" as const, step: k })), { index: 0, part: "closing" }];
    const out: string[] = [];
    for (const [i, still] of parts.entries()) {
      const props = await videoProps(base, brand, { fps: MP4_FPS, outro: false, still, credits: input.credits });
      const inputProps = props as unknown as Record<string, unknown>;
      const composition = await selectComposition({ serveUrl, id: "DiagramVideo", inputProps, puppeteerInstance: browser });
      const output = join(input.outDir, `${input.preset}-diagram-${input.diagram.n}-${i + 1}.png`);
      await renderStill({ composition, serveUrl, inputProps, output, frame: 0, imageFormat: "png", puppeteerInstance: browser });
      out.push(output);
    }
    return out;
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
