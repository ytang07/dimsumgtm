import { mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { now, type Db } from "../../server/db/client";
import type { StudioDeps } from "../library/add";
import { getImages, getSource } from "../library/store";
import { getBrand } from "../style/store";
import type { Diagram, PresetId, Project } from "../types";
import { PRESETS, presetsFor } from "./presets";
import { getDiagrams, getOutputFiles, getSlides, type OutputFile } from "./projects";
import { outDir, projectDir, resolvers } from "./runner";
import { creditsLine } from "./script";

export type CarouselEntry = { kind: "slide"; n: number; output: OutputFile } | { kind: "diagram"; diagram: number; step: number; output: OutputFile };

/**
 * The main carousel at one size, in order: the script's slides, with the strongest diagram's build-up (its step slides)
 * after the slide it explains, or just before the closing slide when that place is missing, the closing slide itself, or past the end.
 */
export function mainSequence(db: Db, projectId: number, preset: PresetId): CarouselEntry[] {
  const outs = getOutputFiles(db, projectId).filter((o) => o.preset === preset);
  const slides: CarouselEntry[] = outs
    .filter((o) => o.kind === "png" && o.format === "carousel" && o.slideN != null)
    .sort((a, b) => a.slideN! - b.slideN!)
    .map((o) => ({ kind: "slide", n: o.slideN!, output: o }));
  const d = getDiagrams(db, projectId).find((x) => x.n === 1);
  if (!d || !slides.length) return slides;
  // The build-up is what's on disk: every deck slide between the cover (1) and the closing (the last), whatever the plan says now.
  const deck = outs.filter((o) => o.kind === "diagram-slide" && o.diagramN === 1 && o.slideN != null);
  const last = Math.max(0, ...deck.map((o) => o.slideN!));
  const steps: CarouselEntry[] = deck
    .filter((o) => o.slideN! >= 2 && o.slideN! < last)
    .sort((a, b) => a.slideN! - b.slideN!)
    .map((o) => ({ kind: "diagram", diagram: 1, step: o.slideN! - 1, output: o }));
  const script = getSlides(db, projectId);
  const closing = script.at(-1)?.layout === "closing" ? script.at(-1)!.n : null;
  const at = slides.findIndex((s) => s.kind === "slide" && s.n === d.placeAfter);
  const fits = d.placeAfter != null && at >= 0 && d.placeAfter !== closing;
  const before = closing != null ? slides.findIndex((s) => s.kind === "slide" && s.n === closing) : slides.length;
  const cut = fits ? at + 1 : before < 0 ? slides.length : before;
  return [...slides.slice(0, cut), ...steps, ...slides.slice(cut)];
}

// "Redrawn from <source>, Figure 3" for a redraw; null for a flow built from the text.
export function figureNotes(db: Db, project: Project, diagrams: Diagram[]): (string | null)[] {
  const images = new Map(getImages(db, project.sourceIds).map((i) => [i.id, i]));
  return diagrams.map((d) => {
    const img = d.sourceImageId != null ? images.get(d.sourceImageId) : undefined;
    if (!img) return null;
    const source = getSource(db, img.sourceId);
    const fig = /^(fig(?:ure)?\.?\s*\d+)/i.exec(img.caption ?? "")?.[1];
    return [`Redrawn from ${source?.title || "the source"}`, fig].filter(Boolean).join(", ");
  });
}

const deckRenderer = async (deps: StudioDeps) => deps.renderDiagramDeck ?? (await import("./render")).renderDiagramDeck;
const carouselSizes = (project: Project) => presetsFor(project.presets, "carousel");

/**
 * Renders diagrams `ns` as their own posts at every carousel size (cover, build-up, closing), with a PDF each, and swaps them in
 * for those diagrams' earlier deck files. The main carousel's PDFs are rebuilt when diagram 1 is among them.
 */
export async function makeDecks(deps: StudioDeps, project: Project, ns: number[], onEach?: (n: number) => void): Promise<void> {
  const { db } = deps;
  const diagrams = getDiagrams(db, project.id).filter((d) => ns.includes(d.n));
  if (!diagrams.length) return;
  const render = await deckRenderer(deps);
  const { assemblePdf } = await import("./render");
  const kit = getBrand(db).kit;
  const notes = figureNotes(db, project, diagrams);
  const credits = creditsLine(project.sourceIds.map((id) => getSource(db, id)).filter((s) => !!s) as NonNullable<ReturnType<typeof getSource>>[]);
  const staging = join(projectDir(deps, project.id), "staging-decks");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const rows: { preset: PresetId; kind: string; diagramN: number; slideN: number | null; path: string }[] = [];
    for (const [i, d] of diagrams.entries()) {
      onEach?.(d.n);
      for (const preset of carouselSizes(project)) {
        const paths = await render({ diagram: d, note: notes[i], credits, kit, preset, outDir: staging, motion: getBrand(db).settings.motion, ...resolvers(db) });
        paths.forEach((p, k) => rows.push({ preset, kind: "diagram-slide", diagramN: d.n, slideN: k + 1, path: p }));
        if (PRESETS[preset].pdf) {
          const pdf = join(staging, `${preset}-diagram-${d.n}.pdf`);
          await assemblePdf(paths, pdf);
          rows.push({ preset, kind: "pdf", diagramN: d.n, slideN: null, path: pdf });
        }
      }
    }
    const dir = outDir(deps, project.id);
    mkdirSync(dir, { recursive: true });
    const moved = rows.map((r) => {
      const to = join(dir, basename(r.path));
      renameSync(r.path, to);
      return { ...r, path: to };
    });
    const old = getOutputFiles(db, project.id).filter((o) => o.diagramN != null && ns.includes(o.diagramN) && (o.kind === "diagram-slide" || (o.kind === "pdf" && o.format === "diagram")));
    db.transaction(() => {
      for (const o of old) db.prepare("delete from studio_outputs where id = ?").run(o.id);
      const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, diagram_n, path, created_at) values (?, ?, ?, 'diagram', ?, ?, ?, ?)");
      for (const r of moved) add.run(project.id, r.preset, r.kind, r.slideN, r.diagramN, r.path, now());
    })();
    const keep = new Set(moved.map((r) => r.path));
    for (const o of old) if (!keep.has(o.path)) rmSync(o.path, { force: true });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  if (ns.includes(1)) await rebuildMainPdfs(deps, project);
}

// The main carousel's PDF at each size that has one, from its slides and the build-up in their order.
export async function rebuildMainPdfs(deps: StudioDeps, project: Project): Promise<void> {
  const { db } = deps;
  const { assemblePdf } = await import("./render");
  const dir = outDir(deps, project.id);
  // A size the project no longer renders at keeps no carousel PDF.
  const sizes = new Set<string>(carouselSizes(project).filter((p) => PRESETS[p].pdf));
  for (const o of getOutputFiles(db, project.id).filter((o) => o.kind === "pdf" && o.format === "carousel" && !sizes.has(o.preset))) {
    db.prepare("delete from studio_outputs where id = ?").run(o.id);
    rmSync(o.path, { force: true });
  }
  for (const preset of carouselSizes(project)) {
    if (!PRESETS[preset].pdf) continue;
    const seq = mainSequence(db, project.id, preset);
    if (!seq.length) continue;
    const path = join(dir, `${preset}.pdf`);
    await assemblePdf(seq.map((e) => e.output.path), path);
    db.transaction(() => {
      db.prepare("delete from studio_outputs where project_id = ? and kind = 'pdf' and format = 'carousel' and preset = ?").run(project.id, preset);
      db.prepare("insert into studio_outputs (project_id, preset, kind, format, path, created_at) values (?, ?, 'pdf', 'carousel', ?, ?)").run(project.id, preset, path, now());
    })();
  }
}
