import { postFields } from "../helpers/diagram";
import { execFileSync } from "node:child_process";
import { mkdirSync, openSync, readSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";
import { beforeAll, describe, expect, it } from "vitest";
import { layoutDiagram } from "../../studio/create/layout";
import { getBundle, renderDiagramDeck, renderDiagramStills, renderDiagramVideo } from "../../studio/create/render";
import { DEFAULT_KIT, DEFAULT_MOTION } from "../../studio/style/store";
import { diagramTiming } from "../../studio/templates/diagram/timing";
import type { Diagram } from "../../studio/types";

const outDir = join(tmpdir(), "studio-diagram-test");
const noAssets = (id: number): string => {
  throw new Error(`unexpected asset ${id}`);
};
const claim = (text: string) => ({ text, kind: "fact" as const, passageIds: [1], status: "traced" as const, reason: null, keptAt: null });
const loop: Diagram = {
  n: 1, title: "The ReAct loop", sourceImageId: null, ...postFields, groups: [{ id: "agent", label: "The model" }], issues: [],
  nodes: [
    { id: "q", label: "Question", kind: "input", group: null, passageIds: [] },
    { id: "t", label: "Thought", kind: "model", group: "agent", passageIds: [] },
    { id: "a", label: "Action", kind: "tool", group: "agent", passageIds: [] },
    { id: "o", label: "Observation", kind: "store", group: null, passageIds: [] },
  ],
  edges: [{ from: "q", to: "t", label: null }, { from: "t", to: "a", label: "decides" }, { from: "a", to: "o", label: null }],
  steps: [
    { nodeIds: ["q", "t"], edgeIds: [0], caption: "A question comes in and the model thinks.", claim: claim("c1") },
    { nodeIds: ["a", "o"], edgeIds: [1, 2], caption: "It acts and reads what comes back.", claim: claim("c2") },
  ],
};
const second: Diagram = { ...loop, n: 2, title: "Chain-of-thought", groups: [], nodes: loop.nodes.slice(0, 2).map((n) => ({ ...n, group: null })), edges: [loop.edges[0]], steps: [{ nodeIds: ["q"], edgeIds: [], caption: "A question.", claim: claim("c") }, { nodeIds: ["t"], edgeIds: [0], caption: "It reasons alone.", claim: claim("d") }] };
const fast = { ...DEFAULT_MOTION, speed: "fast" as const };
const head = (path: string, n: number) => {
  const b = Buffer.alloc(n);
  readSync(openSync(path, "r"), b, 0, n, 0);
  return b;
};

describe("diagramTiming", () => {
  it("gives each diagram a title card, its steps and a hold, joined by transitions, then an outro", () => {
    const t = diagramTiming([loop, second], DEFAULT_MOTION, 30, true);
    expect(t.diagrams[0]).toMatchObject({ title: 60, hold: 90 });
    expect(t.diagrams[0].steps).toEqual([Math.round((2.5 + 0.3 * 8) * 30), Math.round((2.5 + 0.3 * 7) * 30)]);
    const one = 60 + t.diagrams[0].steps.reduce((a, b) => a + b, 0) + 90;
    const two = 60 + t.diagrams[1].steps.reduce((a, b) => a + b, 0) + 90;
    expect(t.total).toBe(one + two + 75 - 2 * 15);
    expect(diagramTiming([loop], { ...DEFAULT_MOTION, transition: "none" }, 30, false).total).toBe(one);
  });
});

describe("rendering diagrams", () => {
  beforeAll(async () => {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    await getBundle();
  }, 180_000);

  it("renders a two-diagram 9:16 video of the right length, with a looping GIF of the first diagram", async () => {
    const seen: number[] = [];
    const r = await renderDiagramVideo({ diagrams: [loop, second], notes: [null, null], kit: DEFAULT_KIT, preset: "shorts-9x16", outDir, motion: fast, resolveAsset: noAssets, onProgress: (p) => seen.push(p), gif: true });
    expect(r.mp4).toBe(join(outDir, "shorts-9x16.mp4"));
    expect(head(r.mp4, 8).subarray(4, 8).toString()).toBe("ftyp");
    expect(r.frames).toBe(diagramTiming([loop, second], fast, 30, true).total);
    expect(head(r.gif!, 6).toString()).toBe("GIF89a");
    expect(await sharp(r.gif!).metadata()).toMatchObject({ width: 720 });
    expect(statSync(r.gif!).size).toBeLessThan(15 * 1024 * 1024);
    expect(r.gifNote).toBeNull();
    expect(seen.at(-1)).toBe(1);
  }, 300_000);

  it("opens on a finished title card, so the video's thumbnail isn't blank", async () => {
    const serveUrl = await getBundle();
    const browser = await openBrowser("chrome");
    try {
      const size = { width: 1080, height: 1350 };
      const inputProps = { diagrams: [{ d: loop, laid: await layoutDiagram(loop, size), note: null }], brand: { kit: DEFAULT_KIT, logoUrl: null, headshotUrl: null, fontUrls: {} }, preset: size, motion: DEFAULT_MOTION, fps: 30, outro: false };
      const composition = await selectComposition({ serveUrl, id: "DiagramVideo", inputProps, puppeteerInstance: browser });
      const [a, b] = [join(outDir, "title-0.png"), join(outDir, "title-30.png")];
      for (const [frame, output] of [[0, a], [30, b]] as const) await renderStill({ composition, serveUrl, inputProps, output, frame, imageFormat: "png", puppeteerInstance: browser });
      const [x, y] = await Promise.all([a, b].map((p) => sharp(p).raw().toBuffer()));
      expect(x.equals(y)).toBe(true);
    } finally {
      await browser.close({ silent: true });
    }
  }, 180_000);

  it("renders each diagram's final frame with every box drawn", async () => {
    const [path] = await renderDiagramStills({ diagrams: [loop], notes: ["Redrawn from ReAct, Figure 1"], kit: DEFAULT_KIT, preset: "carousel-4x5", outDir, motion: DEFAULT_MOTION, resolveAsset: noAssets });
    const size = { width: 1080, height: 1350 };
    const laid = await layoutDiagram(loop, size);
    const { data, info } = await sharp(path).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: 1080, height: 1350 });
    const bg = [data[0], data[1], data[2]];
    for (const n of laid.nodes) {
      // Some pixel in the middle band of each box differs from the background.
      let differs = false;
      for (let x = Math.round(n.x + 4); x < n.x + n.w - 4 && !differs; x += 3) {
        const i = (Math.round(n.y + n.h / 2) * info.width + x) * info.channels;
        differs = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 30;
      }
      expect(differs, n.id).toBe(true);
    }
  }, 300_000);

  it("renders a diagram's post: a cover with the face, one slide per step building up, and a closing", async () => {
    const face = join(outDir, "face.png");
    await sharp({ create: { width: 300, height: 300, channels: 3, background: { r: 230, g: 20, b: 120 } } }).png().toFile(face);
    const paths = await renderDiagramDeck({ diagram: loop, note: null, credits: "Sources: ReAct — Yao et al.", kit: { ...DEFAULT_KIT, handles: ["@yujian"], headshotAssetId: 5 }, preset: "carousel-4x5", outDir: join(outDir, "deck"), motion: DEFAULT_MOTION, resolveAsset: (id) => (id === 5 ? face : noAssets(id)) });
    expect(paths.map((p) => p.split("/").pop())).toEqual(["carousel-4x5-diagram-1-1.png", "carousel-4x5-diagram-1-2.png", "carousel-4x5-diagram-1-3.png", "carousel-4x5-diagram-1-4.png"]);
    for (const p of paths) expect(await sharp(p).metadata()).toMatchObject({ width: 1080, height: 1350 });

    const pixels = async (path: string) => sharp(path).raw().toBuffer({ resolveWithObject: true });
    const magenta = async (path: string) => {
      const { data, info } = await pixels(path);
      let k = 0;
      for (let i = 0; i < data.length; i += info.channels) if (Math.abs(data[i] - 230) < 12 && data[i + 1] < 40 && Math.abs(data[i + 2] - 120) < 12) k++;
      return k / (info.width * info.height);
    };
    expect(await magenta(paths[0])).toBeGreaterThan(0.05);

    // Step 1 shows its boxes (Question, Thought); step 2's (Action, Observation) come in on the next slide.
    const laid = await layoutDiagram(loop, { width: 1080, height: 1350 });
    const drawn = async (path: string, id: string) => {
      const { data, info } = await pixels(path);
      const n = laid.nodes[loop.nodes.findIndex((x) => x.id === id)];
      const bg = [data[(10 * info.width + 10) * info.channels], data[(10 * info.width + 10) * info.channels + 1], data[(10 * info.width + 10) * info.channels + 2]];
      let differs = false;
      for (let x = Math.round(n.x + 4); x < n.x + n.w - 4 && !differs; x += 3) {
        const i = (Math.round(n.y + n.h / 2) * info.width + x) * info.channels;
        differs = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 30;
      }
      return differs;
    };
    expect([await drawn(paths[1], "q"), await drawn(paths[1], "t"), await drawn(paths[1], "a"), await drawn(paths[1], "o")]).toEqual([true, true, false, false]);
    expect([await drawn(paths[2], "a"), await drawn(paths[2], "o")]).toEqual([true, true]);
  }, 300_000);

  it("narrates the video and writes the narration MP3 when the diagram is voiced", async () => {
    const ffmpeg = join(process.cwd(), "node_modules/@remotion/compositor-darwin-arm64/ffmpeg");
    const ffprobe = join(process.cwd(), "node_modules/@remotion/compositor-darwin-arm64/ffprobe");
    const env = { ...process.env, DYLD_LIBRARY_PATH: dirname(ffmpeg) };
    const tone = (name: string, seconds: number) => {
      const p = join(outDir, name);
      execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`, "-ac", "1", p], { env });
      return p;
    };
    const segments = [tone("intro.mp3", 1.5), tone("s1.mp3", 1), tone("s2.mp3", 1), tone("outro.mp3", 1)].map((file, i) => ({ text: `line ${i}`, file, seconds: [1.5, 1, 1, 1][i] }));
    // The voice plays only when it says the diagram's current lines.
    const voicedLoop = { ...loop, narration: { intro: "line 0", steps: ["line 1", "line 2"], outro: "line 3", edited: [false, false, false, false], notes: [] }, voice: { voiceId: "v", modelId: "m", segments } };
    const r = await renderDiagramVideo({ diagrams: [voicedLoop], notes: [null], kit: DEFAULT_KIT, preset: "carousel-4x5", outDir: join(outDir, "voiced"), motion: fast, resolveAsset: noAssets, gif: false, mp3: true, name: "voiced" });
    const streams = execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", r.mp4], { env }).toString().trim().split("\n");
    expect(streams).toContain("audio");
    expect(r.mp3).toBe(join(outDir, "voiced", "voiced.mp3"));
    const secs = Number(execFileSync(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", r.mp3!], { env }).toString());
    expect(secs).toBeGreaterThan(4);

    // A voice for other lines (stale) isn't played.
    const stale = await renderDiagramVideo({ diagrams: [{ ...voicedLoop, narration: { ...voicedLoop.narration, outro: "a new close" } }], notes: [null], kit: DEFAULT_KIT, preset: "carousel-4x5", outDir: join(outDir, "stale"), motion: fast, resolveAsset: noAssets, gif: false, mp3: true, name: "stale" });
    expect(execFileSync(ffprobe, ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", stale.mp4], { env }).toString()).not.toContain("audio");
  }, 300_000);

  it("keeps a GIF that's still too big after the smaller size, with a note", async () => {
    const r = await renderDiagramVideo({ diagrams: [loop], notes: [null], kit: DEFAULT_KIT, preset: "carousel-3x4", outDir: join(outDir, "big"), motion: fast, resolveAsset: noAssets, gif: true }, 1000);
    expect(await sharp(r.gif!).metadata()).toMatchObject({ width: 540 });
    expect(r.gifNote).toMatch(/^GIF is .* MB, over the 0 MB target\.$/);
  }, 300_000);
});
