import { mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { now, type Db } from "../../server/db/client";
import { getModel } from "../../server/providers/registry";
import type { StudioDeps } from "../library/add";
import { getImages, getSource } from "../library/store";
import { getBrand, listRules } from "../style/store";
import type { Diagram, Infographic, Project } from "../types";
import { VOICE_SKIPPED, voiceDiagrams } from "../voice/narrate";
import { figureNotes, makeDecks } from "./decks";
import { deriveDiagrams, reviseDiagram } from "./diagrams";
import { layoutDiagram } from "./layout";
import { deriveInfographic, reviseInfographic } from "./infographic";
import { PRESETS, presetsFor } from "./presets";
import { getDiagrams, getInfographic, getOutputFiles, type OutputFile, getSlides, saveDiagrams, saveInfographic, setProgress } from "./projects";
import type { FitReport } from "./render";
import { infographicIssues, NO_VISION, reportOnly, reviewDiagrams, reviewInfographic, TOO_DENSE } from "./review";
import { outDir, projectDir, resolvers, scriptCtx, trackedProvider } from "./runner";

export type DeriveFn = (deps: StudioDeps, project: Project, note: string | null, opts?: { replanDiagrams?: boolean }) => Promise<void>;
export type ProduceFn = (deps: StudioDeps, project: Project) => Promise<void>;
export type PlanDiagramsFn = (deps: StudioDeps, project: Project, note: string | null) => Promise<void>;

const MAX_FIX_ROUNDS = 2;

// Whether the infographic or any diagram has been planned for this project.
export const hasSpecs = (db: Db, projectId: number): boolean => !!getInfographic(db, projectId) || getDiagrams(db, projectId).length > 0;

// Writes the infographic and diagram specs from the approved script. A format that isn't wanted keeps no spec.
export const deriveFormats: DeriveFn = async (deps, project, note, opts) => {
  const { db } = deps;
  const ctx = scriptCtx(db, project);
  const slides = getSlides(db, project.id);
  const provider = trackedProvider(deps, project.id);
  if (project.formats.infographic) {
    setProgress(db, project.id, "Planning the infographic");
    saveInfographic(db, project.id, await deriveInfographic(provider, ctx, slides, note));
  } else saveInfographic(db, project.id, null);
  if (project.formats.diagram) {
    // Diagrams (and their narration) planned and reviewed at the Script check-in are kept; Update re-plans them.
    if (opts?.replanDiagrams || !getDiagrams(db, project.id).length) await planDiagrams(deps, project, note);
    // Checked now, not later: the strongest diagram goes into the carousel next.
    lastStills.set(project.id, await checkDiagrams(deps, project, "full"));
  } else saveDiagrams(db, project.id, []);
};

/**
 * After the carousel check-in: Yujian's comment revises what isn't in the carousel yet — the infographic and diagrams 2 onwards.
 * (Diagram 1 is already built into the carousel; it can be redone at check-in 3.)
 */
export async function reviseFromNote(deps: StudioDeps, project: Project, note: string): Promise<void> {
  const { db } = deps;
  const provider = trackedProvider(deps, project.id);
  const ctx = scriptCtx(db, project);
  const slides = getSlides(db, project.id);
  const info = getInfographic(db, project.id);
  if (info && project.formats.infographic) {
    setProgress(db, project.id, "Revising the infographic");
    saveInfographic(db, project.id, await reviseInfographic(provider, ctx, slides, info, note));
  }
  const diagrams = getDiagrams(db, project.id);
  const later = diagrams.filter((d) => d.n >= 2);
  if (!later.length || !project.formats.diagram) return;
  setProgress(db, project.id, "Revising the diagrams");
  const vision = getModel(db, project.modelId)?.caps.vision !== false;
  const images = getImages(db, project.sourceIds);
  const revised = await Promise.all(diagrams.map((d) => (d.n >= 2 ? reviseDiagram(provider, ctx, d, images, [note], vision) : d)));
  saveDiagrams(db, project.id, revised);
  lastStills.set(project.id, await checkDiagrams(deps, project, "fit"));
}

// The finished stills from the last check, kept for check-in 3 until the video is made.
const lastStills = new Map<number, string[]>();

/** Plans the diagrams and writes their narration (with the StoryScope pass) from the current script. */
export async function planDiagrams(deps: StudioDeps, project: Project, note: string | null): Promise<void> {
  if (deps.planDiagrams) return deps.planDiagrams(deps, project, note);
  const { db } = deps;
  setProgress(db, project.id, "Planning the diagrams and their narration");
  const vision = getModel(db, project.modelId)?.caps.vision !== false;
  saveDiagrams(db, project.id, await deriveDiagrams(trackedProvider(deps, project.id), scriptCtx(db, project), getSlides(db, project.id), getImages(db, project.sourceIds), note, vision));
}

// Renders, reviews and stores the infographic and diagram video.
export const produceFormats: ProduceFn = async (deps, project) => {
  if (project.formats.infographic && getInfographic(deps.db, project.id)) await makeInfographic(deps, project, "full");
  const diagrams = getDiagrams(deps.db, project.id);
  if (project.formats.diagram && diagrams.length) {
    // Posts of diagrams a new plan no longer has go.
    const current = new Set(diagrams.map((d) => d.n));
    replaceOutputs(deps.db, project.id, ["diagram-slide", "pdf"], [], (o) => o.format === "diagram" && o.diagramN != null && !current.has(o.diagramN));
    // Diagram 1's post was made with the carousel (its build-up is in it); the rest are made here.
    if (project.formats.carousel) {
      const have = new Set(getOutputFiles(deps.db, project.id).filter((o) => o.kind === "diagram-slide").map((o) => o.diagramN));
      const todo = diagrams.filter((d) => d.n !== 1 || !have.has(1)).map((d) => d.n);
      await makeDecks(deps, project, todo, (n) => setProgress(deps.db, project.id, `Making diagram post ${n} of ${diagrams.length}`));
    }
    const stills = lastStills.get(project.id) ?? (await checkDiagrams(deps, project, "fit"));
    await narrate(deps, project);
    lastStills.delete(project.id);
    await makeDiagramVideo(deps, project, stills);
  }
};


const stillsRenderer = async (deps: StudioDeps) => deps.renderDiagramStills ?? (await import("./render")).renderDiagramStills;
const videoRenderer = async (deps: StudioDeps) => deps.renderDiagramVideo ?? (await import("./render")).renderDiagramVideo;
const diagramPresets = (project: Project) => presetsFor(project.presets, "diagram");

/**
 * Checks every diagram at the first video size: its labels (from planning), whether it's too dense to read, and, in "full",
 * a visual check against the original figure with up to 2 fix rounds. Saves the diagrams with what's left and returns their finished stills.
 */
export async function checkDiagrams(deps: StudioDeps, project: Project, review: "full" | "fit"): Promise<string[]> {
  const { db } = deps;
  let diagrams = getDiagrams(db, project.id);
  const preset = diagramPresets(project)[0];
  const kit = getBrand(db).kit;
  const renderStills = await stillsRenderer(deps);
  const vision = getModel(db, project.modelId)?.caps.vision !== false;
  const provider = trackedProvider(deps, project.id);
  const images = getImages(db, project.sourceIds);
  const staging = join(projectDir(deps, project.id), "staging-diagram-stills");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  const problemsOf = async (ds: Diagram[], stills: string[]) => {
    const found = new Map<number, string[]>(ds.map((d) => [d.n, [...d.issues]]));
    // Every video size, not just the one the stills are rendered at: a diagram that fits 9:16 can be too dense at 4:5.
    for (const d of ds) {
      for (const p of diagramPresets(project)) {
        if ((await layoutDiagram(d, { width: PRESETS[p].width, height: PRESETS[p].height })).dense) found.get(d.n)!.push(`${TOO_DENSE} at ${PRESETS[p].label}`);
      }
    }
    if (review === "full" && vision) {
      const figure = (d: Diagram) => images.find((i) => i.id === d.sourceImageId)?.path ?? null;
      for (const p of await reviewDiagrams(provider, ds.map((d, i) => ({ d, still: stills[i], figure: figure(d) })), listRules(db), kit)) found.get(p.n)?.push(p.issue);
    } else if (review === "full") found.get(ds[0].n)?.push(NO_VISION);
    return new Map([...found].map(([n, list]) => [n, [...new Set(list)]]));
  };
  setProgress(db, project.id, "Checking the diagrams");
  let stills = await renderStills({ diagrams, notes: figureNotes(db, project, diagrams), kit, preset, outDir: staging, motion: getBrand(db).settings.motion, ...resolvers(db) });
  let problems = await problemsOf(diagrams, stills);
  if (review === "full") {
    for (let round = 0; round < MAX_FIX_ROUNDS; round++) {
      const fix = diagrams.filter((d) => problems.get(d.n)!.some((p) => !reportOnly(p)));
      if (!fix.length) break;
      setProgress(db, project.id, `Fixing diagram${fix.length === 1 ? "" : "s"} ${fix.map((d) => d.n).join(", ")}`);
      const ctx = scriptCtx(db, project);
      diagrams = await Promise.all(diagrams.map((d) => (fix.includes(d) ? reviseDiagram(provider, ctx, d, images, problems.get(d.n)!.filter((p) => !reportOnly(p)), vision, { keepLines: true }) : d)));
      stills = await renderStills({ diagrams, notes: figureNotes(db, project, diagrams), kit, preset, outDir: staging, motion: getBrand(db).settings.motion, ...resolvers(db) });
      setProgress(db, project.id, "Checking the diagrams");
      problems = await problemsOf(diagrams, stills);
    }
  }
  saveDiagrams(db, project.id, diagrams.map((d) => ({ ...d, issues: problems.get(d.n) ?? [] })));
  return stills;
}

/**
 * Voices the narration (diagrams `ns`, or all), or notes on every diagram why the videos stay silent. A note from an earlier run goes.
 */
export async function narrate(deps: StudioDeps, project: Project, ns?: number[]): Promise<void> {
  setProgress(deps.db, project.id, "Voicing the narration");
  const why = await voiceDiagrams(deps, project, ns);
  const ds = getDiagrams(deps.db, project.id);
  saveDiagrams(deps.db, project.id, ds.map((d) => (ns && !ns.includes(d.n) ? d : { ...d, issues: [...d.issues.filter((x) => !x.startsWith(VOICE_SKIPPED)), ...(why ? [why] : [])] })));
}

/**
 * Renders a video per diagram at every diagram size (`<preset>-diagram-<n>.mp4`), and a GIF per diagram at the first feed size
 * (4:5 or 3:4), then swaps them and the diagrams' stills in for those diagrams' old files. `only` limits it to some diagrams (a redo);
 * a full run also drops the earlier combined video. Nothing changes if a render fails.
 */
export async function makeDiagramVideo(deps: StudioDeps, project: Project, stills: string[], only?: number[]): Promise<void> {
  const { db } = deps;
  const all = getDiagrams(db, project.id);
  const diagrams = only ? all.filter((d) => only.includes(d.n)) : all;
  const presets = diagramPresets(project);
  const gifAt = presets.find((p) => p === "carousel-4x5" || p === "carousel-3x4");
  const render = await videoRenderer(deps);
  const kit = getBrand(db).kit;
  const notes = figureNotes(db, project, diagrams);
  const staging = join(projectDir(deps, project.id), "staging-video");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const made: { n: number; preset: (typeof presets)[number]; mp4: string; gif: string | null; gifNote: string | null; mp3: string | null }[] = [];
    const total = diagrams.length * presets.length;
    let done = 0;
    let shown = -1;
    for (const [i, d] of diagrams.entries()) {
      for (const preset of presets) {
        const r = await render({
          diagrams: [d], notes: [notes[i]], kit, preset, outDir: staging, motion: getBrand(db).settings.motion, ...resolvers(db), gif: preset === gifAt, mp3: preset === presets[0], name: `${preset}-diagram-${d.n}`,
          onProgress: (share) => {
            const pct = Math.floor(((done + share) / total) * 100);
            if (pct >= shown + 5) setProgress(db, project.id, `Making the videos (${(shown = pct)}%)`);
          },
        });
        made.push({ n: d.n, preset, ...r });
        done++;
      }
    }
    const dir = outDir(deps, project.id);
    mkdirSync(dir, { recursive: true });
    const move = (from: string) => {
      const to = join(dir, basename(from));
      renameSync(from, to);
      return to;
    };
    // `stills` are in the same order as all the diagrams the check covered.
    const stillFor = new Map(all.map((d, i) => [d.n, stills[i]]));
    const rows = [
      ...made.flatMap((m) => [
        { preset: m.preset, kind: "mp4", format: "diagram", diagramN: m.n, path: move(m.mp4) },
        ...(m.gif ? [{ preset: m.preset, kind: "gif", format: "diagram", diagramN: m.n, path: move(m.gif), note: m.gifNote }] : []),
        ...(m.mp3 ? [{ preset: m.preset, kind: "mp3", format: "diagram", diagramN: m.n, path: move(m.mp3) }] : []),
      ]),
      ...diagrams.flatMap((d) => (stillFor.get(d.n) ? [{ preset: presets[0], kind: "diagram-still", format: "diagram", diagramN: d.n, path: move(stillFor.get(d.n)!) }] : [])),
    ];
    const ns = diagrams.map((d) => d.n);
    // A full run replaces every video, still and old combined video; a redo only its diagrams'.
    replaceOutputs(db, project.id, ["mp4", "gif", "mp3", "diagram-still"], rows, only ? (o) => o.diagramN != null && ns.includes(o.diagramN) : undefined);
    setProgress(db, project.id, null);
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(join(projectDir(deps, project.id), "staging-diagram-stills"), { recursive: true, force: true });
  }
}

const pagesRenderer = async (deps: StudioDeps) => deps.renderInfographic ?? (await import("./render")).renderInfographic;

// Swaps a format's output rows and files for freshly staged ones; files nothing points at any more go.
export function replaceOutputs(
  db: Db,
  projectId: number,
  kinds: string[],
  rows: { preset: string; kind: string; format: string; slideN?: number | null; diagramN?: number | null; path: string; note?: string | null }[],
  which: (o: OutputFile) => boolean = () => true,
): void {
  const old = getOutputFiles(db, projectId).filter((o) => kinds.includes(o.kind) && which(o));
  const keep = new Set(rows.map((r) => r.path));
  db.transaction(() => {
    for (const o of old) db.prepare("delete from studio_outputs where id = ?").run(o.id);
    const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, diagram_n, path, note, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)");
    for (const r of rows) add.run(projectId, r.preset, r.kind, r.format, r.slideN ?? null, r.diagramN ?? null, r.path, r.note ?? null, now());
  })();
  for (const o of old) if (!keep.has(o.path)) rmSync(o.path, { force: true });
}

/**
 * Renders the infographic at every infographic size and checks it. "full" also runs the visual check and up to 2 fix rounds;
 * "fit" (after a redo from Yujian's comment) only records what the measuring finds. The files reach out/ only when all sizes rendered.
 */
export async function makeInfographic(deps: StudioDeps, project: Project, review: "full" | "fit"): Promise<Infographic | null> {
  const { db } = deps;
  let info = getInfographic(db, project.id);
  if (!info) return null;
  const presets = presetsFor(project.presets, "infographic");
  const render = await pagesRenderer(deps);
  const kit = getBrand(db).kit;
  const staging = join(projectDir(deps, project.id), "staging-infographic");
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    const renderAll = async (i: Infographic) => {
      const pages: { preset: (typeof presets)[number]; path: string; fit: FitReport }[] = [];
      for (const preset of presets) pages.push({ preset, ...(await render({ info: i, kit, preset, outDir: staging, ...resolvers(db) })) });
      return pages;
    };
    setProgress(db, project.id, "Rendering the infographic");
    let pages = await renderAll(info);
    let problems: string[];
    if (review === "full") {
      const provider = trackedProvider(deps, project.id);
      const vision = getModel(db, project.modelId)?.caps.vision !== false;
      const check = (i: Infographic) => reviewInfographic(provider, i, pages, listRules(db), kit, vision);
      setProgress(db, project.id, "Checking the infographic");
      problems = await check(info);
      for (let round = 0; round < MAX_FIX_ROUNDS; round++) {
        const fix = problems.filter((p) => !reportOnly(p));
        if (!fix.length) break;
        setProgress(db, project.id, "Fixing the infographic");
        info = await reviseInfographic(provider, scriptCtx(db, project), getSlides(db, project.id), info, ["Fix these problems found in the rendered infographic:", ...fix.map((p) => `- ${p}`)].join("\n"));
        pages = await renderAll(info);
        setProgress(db, project.id, "Checking the infographic");
        problems = await check(info);
      }
    } else problems = infographicIssues(info, pages, kit);
    info = { ...info, issues: problems };
    saveInfographic(db, project.id, info);
    const dir = outDir(deps, project.id);
    mkdirSync(dir, { recursive: true });
    const rows = pages.map((p) => {
      const to = join(dir, basename(p.path));
      renameSync(p.path, to);
      return { preset: p.preset, kind: "infographic", format: "infographic", path: to };
    });
    replaceOutputs(db, project.id, ["infographic"], rows);
    return info;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}
