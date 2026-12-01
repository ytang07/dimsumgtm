import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { now, type Db } from "../../server/db/client";
import { getModel } from "../../server/providers/registry";
import type { ModelProvider } from "../../server/providers/types";
import type { StudioDeps } from "../library/add";
import { getAsset } from "../assets";
import { getImages, getPassages, getSource } from "../library/store";
import { studioPaths } from "../paths";
import { getBrand, listRules } from "../style/store";
import type { Angle, PresetId, Project, ProjectState, Slide, Source } from "../types";
import { proposeAngles } from "./angles";
import { buildSourceContext } from "./context";
import { PRESETS, presetsFor } from "./presets";
import { makeDecks, rebuildMainPdfs } from "./decks";
import { deriveFormats, hasSpecs, planDiagrams, produceFormats, reviseFromNote } from "./formats";
import { addUsage, getDiagrams, getOutputFiles, getProject, getSlides, saveDiagrams, saveSlides, setNotePending, setProgress, setStale, setState } from "./projects";
import type { FitReport, RenderedSlide, RenderInput } from "./render";
import { CHECK_SOURCE, deterministicIssues, reportOnly, reviewSlides, type Problem } from "./review";
import { reviseSlides, RevisionRefusedError, writeScript, type ScriptCtx } from "./script";

export const PLAN_FAILED = "Planning the diagrams failed: ";

export type Stage = "angles" | "script" | "render" | "derive" | "produce";
// rerender: a re-render at check-in 3, which re-makes the formats from their existing specs instead of planning them again.
export type StageOpts = { feedback?: { comment: string; previous: Angle[] }; note?: string; rerender?: boolean };

export class BusyError extends Error {
  constructor() {
    super("This project is already working on a step.");
  }
}

const WORKING: Record<Stage, ProjectState> = { angles: "reading", script: "scripting", render: "rendering", derive: "deriving", produce: "producing" };
const PROGRESS: Record<Stage, string> = { angles: "Reading the sources", script: "Writing the script", render: "Rendering slides", derive: "Planning the infographic and diagrams", produce: "Making the infographic and video" };
const WORKING_STATES: ProjectState[] = ["reading", "scripting", "rendering", "deriving", "producing"];

// One stage (or other change to the script) at a time per project, in this process.
const running = new Map<number, Promise<unknown>>();
export const isBusy = (projectId: number) => running.has(projectId);
export const whenIdle = (projectId: number): Promise<void> => (running.get(projectId) ?? Promise.resolve()).then(() => {}, () => {});

// Holds the project's lock while `fn` runs, so stages and edits can't interleave.
export function exclusive<T>(projectId: number, fn: () => Promise<T>): Promise<T> {
  if (running.has(projectId)) throw new BusyError();
  const task = fn().finally(() => running.delete(projectId));
  running.set(projectId, task.catch(() => {}));
  return task;
}

// Records each call's usage on the project as it happens.
export function trackedProvider(deps: StudioDeps, projectId: number): ModelProvider {
  const project = getProject(deps.db, projectId);
  if (!project) throw new Error(`No project ${projectId}`);
  if (!deps.providerFor) throw new Error("No model is set up. Add one in Settings.");
  const inner = deps.providerFor(project.modelId);
  return {
    async generate(req) {
      const res = await inner.generate(req);
      addUsage(deps.db, projectId, res.usage);
      return res;
    },
  };
}

// Where the renderer finds each figure and brand asset on disk.
export function resolvers(db: Db): Pick<RenderInput, "resolveImage" | "resolveAsset"> {
  return {
    resolveImage: (id) => {
      const row = db.prepare("select i.path from studio_images i join studio_sources s on s.id = i.source_id where i.id = ? and s.user_id = 'local'").get(id) as { path: string } | undefined;
      if (!row) throw new Error(`Figure ${id} is no longer in the library.`);
      return row.path;
    },
    resolveAsset: (id) => {
      const asset = getAsset(db, id);
      if (!asset) throw new Error(`Brand file ${id} is missing. Upload it again in the style guide.`);
      return asset.path;
    },
  };
}

function loadSources(db: Db, project: Project) {
  const sources = project.sourceIds.map((id) => getSource(db, id)).filter((s): s is Source => !!s);
  const ids = sources.map((s) => s.id);
  const passages = getPassages(db, ids);
  const images = getImages(db, ids);
  return { sources, passages, images, ...buildSourceContext(sources, passages, images) };
}

async function angles(deps: StudioDeps, project: Project, opts: StageOpts) {
  const { db } = deps;
  const { text, note } = loadSources(db, project);
  const found = await proposeAngles(trackedProvider(deps, project.id), { sourceText: text, rules: listRules(db), settings: getBrand(db).settings }, opts.feedback);
  setState(db, project.id, "angles", { angles: found, contextNote: note });
}

export function scriptCtx(db: Db, project: Project, note?: string): ScriptCtx {
  const { sources, passages, images, text } = loadSources(db, project);
  return {
    sourceText: text, rules: listRules(db), settings: getBrand(db).settings, sources, note,
    passageIds: new Set(passages.map((p) => p.id)), imageIds: new Set(images.map((i) => i.id)), passages: new Map(passages.map((p) => [p.id, p])),
  };
}

async function script(deps: StudioDeps, project: Project, opts: StageOpts) {
  const { db } = deps;
  if (!project.chosenAngle) throw new Error("Pick an angle first.");
  saveSlides(db, project.id, await writeScript(trackedProvider(deps, project.id), scriptCtx(db, project, opts.note), project.chosenAngle));
  // The diagrams and their narration are planned with the script, so Yujian reviews the narration at the same check-in.
  // A planning failure keeps the script: check-in 2 says so and offers to plan them again.
  let failure: string | undefined;
  if (project.formats.diagram) {
    try {
      await planDiagrams(deps, project, null);
      setStale(db, project.id, false);
    } catch (err) {
      failure = `${PLAN_FAILED}${(err as Error).message || String(err)}`;
    }
  }
  setState(db, project.id, "script", { progress: failure });
  schedulePreviews(deps, project.id);
}

// The sizes the carousel renders at; previews use the first, or 4:5 when the carousel isn't rendered.
const carouselPresets = (project: Project): PresetId[] => presetsFor(project.presets, "carousel");
const previewPreset = (project: Project): PresetId => carouselPresets(project)[0] ?? "carousel-4x5";

// Rough previews of the project's first preset. They're optional: a failure is noted in progress and the project stays at check-in 2.
export async function renderPreviews(deps: StudioDeps, projectId: number): Promise<void> {
  const { db } = deps;
  try {
    const project = getProject(db, projectId);
    if (!project) return;
    const outDir = join(studioPaths(deps.config.studioDir).projects, String(projectId), "previews");
    mkdirSync(outDir, { recursive: true });
    const render = deps.render ?? (await import("./render")).renderSlides;
    const done = await render({ slides: getSlides(db, projectId), kit: getBrand(db).kit, preset: previewPreset(project), outDir, scale: 0.4, ...resolvers(db) });
    db.transaction(() => {
      db.prepare("delete from studio_outputs where project_id = ? and kind = 'preview'").run(projectId);
      const add = db.prepare("insert into studio_outputs (project_id, preset, kind, slide_n, path, created_at) values (?, ?, 'preview', ?, ?, ?)");
      done.forEach((r) => add.run(projectId, previewPreset(project), r.n, r.path, now()));
    })();
    const keep = new Set(done.map((r) => r.path));
    for (const f of readdirSync(outDir)) if (!keep.has(join(outDir, f))) rmSync(join(outDir, f), { force: true });
    db.prepare("update studio_projects set progress = null where id = ? and state = 'script' and progress like 'Previews failed%' and user_id = 'local'").run(projectId);
  } catch (err) {
    db.prepare("update studio_projects set progress = ? where id = ? and state = 'script' and user_id = 'local'").run(`Previews failed: ${(err as Error).message || String(err)}`, projectId);
  }
}

// Previews render in the background, one run after another per project, so the latest slides win.
const previewing = new Map<number, Promise<void>>();
export const whenPreviewsIdle = (projectId: number): Promise<void> => previewing.get(projectId) ?? Promise.resolve();
export function schedulePreviews(deps: StudioDeps, projectId: number): void {
  const task = (previewing.get(projectId) ?? Promise.resolve()).then(() => renderPreviews(deps, projectId));
  previewing.set(projectId, task);
  void task.finally(() => previewing.get(projectId) === task && previewing.delete(projectId));
}

const MAX_FIX_ROUNDS = 2;
const NO_FIT: FitReport = { overflow: [], shrunk: [], figureTooSmall: false, contentShare: null };
export const projectDir = (deps: StudioDeps, projectId: number) => join(studioPaths(deps.config.studioDir).projects, String(projectId));
export const outDir = (deps: StudioDeps, projectId: number) => join(projectDir(deps, projectId), "out");
const renderer = async (deps: StudioDeps) => deps.render ?? (await import("./render")).renderSlides;

// Each preset's latest render, by slide number.
type Rendered = Map<PresetId, Map<number, RenderedSlide>>;

const contentKey = (s: Slide) => JSON.stringify([s.layout, s.slots, s.figureImageId, s.take]);
// Slides that differ from the slide that was at their position. A split shifts the slides after it, and files are named by position.
const changedAt = (old: Slide[], next: Slide[]) => new Set(next.filter((s, i) => !old[i] || contentKey(old[i]) !== contentKey(s)).map((s) => s.n));

// Fresh renders go to a staging folder and reach out/ only in writeOutputs, so a render that fails partway leaves the last good files alone.
async function withStaging<T>(deps: StudioDeps, projectId: number, fn: (staging: string) => Promise<T>): Promise<T> {
  const staging = join(projectDir(deps, projectId), "staging");
  rmSync(staging, { recursive: true, force: true }); // left over from a run Agent Hub didn't finish
  mkdirSync(staging, { recursive: true });
  try {
    return await fn(staging);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

// Renders `only` (or every slide, for a preset with nothing rendered yet) for each preset into `staging`; returns the fresh renders.
async function renderInto(deps: StudioDeps, staging: string, slides: Slide[], rendered: Rendered, only: Set<number> | null): Promise<RenderedSlide[]> {
  const { db } = deps;
  const render = await renderer(deps);
  const kit = getBrand(db).kit;
  const fresh: RenderedSlide[] = [];
  for (const [preset, done] of rendered) {
    for (const n of [...done.keys()]) if (n > slides.length) done.delete(n);
    const some = only && done.size ? slides.filter((s) => only.has(s.n)) : slides;
    if (!some.length) continue;
    for (const r of await render({ slides: some, kit, preset, outDir: staging, ...resolvers(db) })) {
      done.set(r.n, r);
      fresh.push(r);
    }
  }
  return fresh;
}

function renderedFromOutputs(db: Db, project: Project): Rendered {
  const rendered: Rendered = new Map(carouselPresets(project).map((p) => [p, new Map()]));
  for (const o of getOutputFiles(db, project.id)) if (o.kind === "png" && o.slideN != null) rendered.get(o.preset)?.set(o.slideN, { n: o.slideN, path: o.path, fit: NO_FIT });
  return rendered;
}

// Moves the staged renders into out/, replaces the project's PNG and PDF outputs with `rendered`, builds each PDF from its PNGs, and removes files nothing points at.
async function writeOutputs(deps: StudioDeps, projectId: number, slideCount: number, rendered: Rendered, staging: string): Promise<void> {
  const { db } = deps;
  const dir = outDir(deps, projectId);
  mkdirSync(dir, { recursive: true });
  for (const done of rendered.values()) {
    for (const r of done.values()) {
      if (dirname(r.path) !== staging) continue;
      const to = join(dir, basename(r.path));
      renameSync(r.path, to);
      done.set(r.n, { ...r, path: to });
    }
  }
  const rows: { preset: PresetId; kind: "png"; n: number | null; path: string }[] = [];
  for (const [preset, done] of rendered) {
    const pngs = [...done.values()].filter((r) => r.n <= slideCount).sort((a, b) => a.n - b.n);
    rows.push(...pngs.map((r) => ({ preset, kind: "png" as const, n: r.n, path: r.path })));
  }
  db.transaction(() => {
    db.prepare("delete from studio_outputs where project_id = ? and kind = 'png' and format = 'carousel'").run(projectId);
    const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, created_at) values (?, ?, ?, 'carousel', ?, ?, ?)");
    rows.forEach((r) => add.run(projectId, r.preset, r.kind, r.n, r.path, now()));
  })();
  // The PDFs include the strongest diagram's build-up, so they're built from the merged sequence.
  await rebuildMainPdfs(deps, getProject(db, projectId)!);
  // Other formats' files (diagram posts, infographic, video, and earlier slide animations) aren't this function's to remove.
  const keep = new Set(getOutputFiles(db, projectId).filter((o) => o.kind !== "preview").map((o) => o.path));
  for (const f of readdirSync(dir)) if (!keep.has(join(dir, f))) rmSync(join(dir, f), { force: true });
}

// A slide the review changed whose claims no longer trace is shown at check-in 3 instead of blocking it.
const withSourceNote = (s: Slide, issues: string[], changed = s.changedInReview): Slide => ({ ...s, issues: changed && s.claims.some((c) => c.status === "flagged") ? [...issues, CHECK_SOURCE] : issues });

const fixInstruction = (problems: Problem[]) =>
  ["Fix these problems found in the rendered slides. Shorten or re-flow the text, change the layout, or split a crowded slide in two.", ...problems.map((p) => `- Slide ${p.n}: ${p.issue}`)].join("\n");

async function reviewAll(deps: StudioDeps, provider: ModelProvider, vision: boolean, slides: Slide[], rendered: Rendered): Promise<Problem[]> {
  const { db } = deps;
  const kit = getBrand(db).kit;
  const rules = listRules(db);
  const all: Problem[] = [];
  for (const [preset, done] of rendered) {
    for (const p of await reviewSlides(provider, slides, [...done.values()], rules, kit, vision)) {
      const issue = rendered.size > 1 && !reportOnly(p.issue) ? `${p.issue} (${PRESETS[preset].label})` : p.issue;
      if (!all.some((a) => a.n === p.n && a.issue === issue)) all.push({ n: p.n, issue });
    }
  }
  return all;
}

const wantsMore = (p: Project) => p.formats.infographic || p.formats.diagram;

// Plans the infographic and diagrams from the approved script, then makes them, then opens check-in 3.
// Plans (and checks) the infographic and diagrams from the approved script. On Approve the diagrams reviewed at check-in 2 are kept
// (still marked out of date if the script changed after them); Update re-plans them.
async function plan(deps: StudioDeps, projectId: number, note: string | null, replanDiagrams = false) {
  const { db } = deps;
  const before = getProject(db, projectId)!;
  const kept = !replanDiagrams && getDiagrams(db, projectId).length > 0;
  setState(db, projectId, "deriving", { progress: PROGRESS.derive });
  await (deps.derive ?? deriveFormats)(deps, getProject(db, projectId)!, note, { replanDiagrams });
  setStale(db, projectId, kept && before.derivedStale);
}

// The strongest diagram's post, whose build-up goes inside the main carousel (and into its PDFs).
async function mainBuildUp(deps: StudioDeps, projectId: number) {
  const { db } = deps;
  const project = getProject(db, projectId)!;
  if (!project.formats.carousel || !getDiagrams(db, projectId).some((d) => d.n === 1)) return;
  setState(db, projectId, "rendering", { progress: "Building the diagram into the carousel" });
  await makeDecks(deps, project, [1]);
}

async function deriveThenProduce(deps: StudioDeps, projectId: number, note: string | null) {
  await plan(deps, projectId, note, true);
  await mainBuildUp(deps, projectId);
  await produce(deps, projectId);
}

async function produce(deps: StudioDeps, projectId: number) {
  const { db } = deps;
  setState(db, projectId, "producing", { progress: "Making the infographic and video" });
  await (deps.produce ?? produceFormats)(deps, getProject(db, projectId)!);
  setState(db, projectId, "review");
}

async function render(deps: StudioDeps, project: Project, opts: StageOpts) {
  const { db } = deps;
  const id = project.id;
  if (opts.rerender) {
    // Re-renders re-make what was planned; they don't plan again (that's Update, which costs model calls).
    const revised = project.formats.carousel ? await renderCarousel(deps, project) : false;
    if (!wantsMore(project) || !hasSpecs(db, id)) return setState(db, id, "review");
    if (revised) setStale(db, id, true);
    await mainBuildUp(deps, id);
    return produce(deps, id);
  }
  // The diagrams are planned first: the carousel carries the strongest one's build-up.
  if (wantsMore(project)) {
    await plan(deps, id, project.diagramNote);
    setState(db, id, "rendering", { progress: PROGRESS.render });
  }
  if (project.formats.carousel) await renderCarousel(deps, project);
  if (!wantsMore(project)) return setState(db, id, "review");
  await mainBuildUp(deps, id);
  if (project.pauseAfterCarousel && project.formats.carousel) return setState(db, id, "carousel");
  await produce(deps, id);
}

async function derive(deps: StudioDeps, project: Project, opts: StageOpts) {
  await deriveThenProduce(deps, project.id, opts.note ?? project.diagramNote);
}

// Makes the infographic, diagram posts and videos from their existing plans: after the carousel check-in (with its comment), or as a retry.
async function produceStage(deps: StudioDeps, project: Project, opts: StageOpts) {
  // A retry re-applies a comment that didn't get through.
  const note = opts.note ?? (project.notePending ? project.diagramNote : null);
  if (note) {
    setState(deps.db, project.id, "producing", { progress: "Applying your comment" });
    await reviseFromNote(deps, project, note);
    setNotePending(deps.db, project.id, false);
  }
  await produce(deps, project.id);
}

/**
 * The build-up follows the slide it was placed after, by content: when slides are split, cut or reordered, diagram 1 is re-pointed
 * to wherever that slide now is (or to no slide, which puts the build-up before the closing slide).
 */
function followPlacement(db: Db, projectId: number, before: Slide[], after: Slide[]): void {
  const diagrams = getDiagrams(db, projectId);
  const d = diagrams.find((x) => x.n === 1);
  if (!d || d.placeAfter == null) return;
  const was = before.find((s) => s.n === d.placeAfter);
  const now = was ? after.find((s) => contentKey(s) === contentKey(was)) : undefined;
  // Not found: the slide itself was rewritten in place (same slide count) and keeps its number; otherwise it's gone.
  const next = now?.n ?? (was && before.length === after.length ? d.placeAfter : null);
  if (next !== d.placeAfter) saveDiagrams(db, projectId, diagrams.map((x) => (x.n === 1 ? { ...x, placeAfter: next } : x)));
}

// Renders and self-reviews the carousel at its sizes; returns whether a fix round changed the slides.
async function renderCarousel(deps: StudioDeps, project: Project): Promise<boolean> {
  const { db } = deps;
  const id = project.id;
  let revised = false;
  const original = getSlides(db, id);
  // Previews and the final render never run at once.
  await whenPreviewsIdle(id);
  const provider = trackedProvider(deps, id);
  const vision = getModel(db, project.modelId)?.caps.vision !== false;
  const ctx = scriptCtx(db, project);
  await withStaging(deps, id, async (staging) => {
    let slides = saveSlides(db, id, getSlides(db, id).map((s) => ({ ...s, issues: [], changedInReview: false })));
    const rendered: Rendered = new Map(carouselPresets(project).map((p) => [p, new Map()]));
    await renderInto(deps, staging, slides, rendered, null);
    setProgress(db, id, "Checking the slides");
    let problems = await reviewAll(deps, provider, vision, slides, rendered);

    for (let round = 0; round < MAX_FIX_ROUNDS; round++) {
      const fix = problems.filter((p) => !reportOnly(p.issue));
      if (!fix.length) break;
      const target = [...new Set(fix.map((p) => p.n))].sort((a, b) => a - b);
      setProgress(db, id, `Fixing slide${target.length === 1 ? "" : "s"} ${target.join(", ")}`);
      let next: Slide[];
      try {
        next = await reviseSlides(provider, ctx, slides, fixInstruction(fix), target);
      } catch (err) {
        if (err instanceof RevisionRefusedError) break; // the problems stay on the slides for check-in 3
        throw err;
      }
      const changed = changedAt(slides, next);
      if (changed.size) revised = true;
      const before = new Set(slides.map(contentKey));
      slides = saveSlides(db, id, next.map((s) => (changed.has(s.n) && !before.has(contentKey(s)) ? { ...s, changedInReview: true } : s)));
      await renderInto(deps, staging, slides, rendered, changed);
      setProgress(db, id, "Checking the slides");
      problems = await reviewAll(deps, provider, vision, slides, rendered);
    }

    slides = saveSlides(db, id, slides.map((s) => withSourceNote(s, problems.filter((p) => p.n === s.n).map((p) => p.issue))));
    // Fix rounds can split slides: the build-up keeps following its slide.
    if (revised) followPlacement(db, id, original, slides);
    await writeOutputs(deps, id, slides.length, rendered, staging);
  });
  return revised;
}

// Check-in 3: revises slide n from Yujian's comment, re-renders what changed for every preset and rebuilds the PDFs.
export async function redoSlide(deps: StudioDeps, project: Project, n: number, instruction: string): Promise<Slide[]> {
  const { db } = deps;
  const slides = getSlides(db, project.id);
  const next = await reviseSlides(trackedProvider(deps, project.id), scriptCtx(db, project), slides, instruction, [n]);
  const changed = changedAt(slides, next);
  const rendered = renderedFromOutputs(db, project);
  const saved = await withStaging(deps, project.id, async (staging) => {
    const fresh = await renderInto(deps, staging, next, rendered, changed);
    const found = deterministicIssues(next, fresh, getBrand(db).kit);
    const saved = saveSlides(db, project.id, next.map((s) => (changed.has(s.n) ? withSourceNote(s, [...new Set(found.filter((p) => p.n === s.n).map((p) => p.issue))], true) : s)));
    if (changed.size && hasSpecs(db, project.id)) setStale(db, project.id, true); // the infographic and diagrams came from the old slides
    if (changed.size) followPlacement(db, project.id, slides, saved);
    await writeOutputs(deps, project.id, saved.length, rendered, staging);
    return saved;
  });
  return saved;
}

const STAGES: Record<Stage, (deps: StudioDeps, project: Project, opts: StageOpts) => Promise<void>> = { angles, script, render, derive, produce: produceStage };

// Resolves once the stage has finished or failed; a failure is stored on the project, not thrown.
export async function runStage(deps: StudioDeps, projectId: number, stage: Stage, opts: StageOpts = {}): Promise<void> {
  const { db } = deps;
  return exclusive(projectId, async () => {
    const project = getProject(db, projectId);
    if (!project) return;
    setState(db, projectId, WORKING[stage], { progress: PROGRESS[stage] });
    try {
      await STAGES[stage](deps, project, opts);
    } catch (err) {
      // A stage can move through several working states (render → deriving → producing); retry resumes from the one that failed.
      const at = getProject(db, projectId)?.state;
      const failedFrom = at && WORKING_STATES.includes(at) ? at : WORKING[stage];
      setState(db, projectId, "failed", { failedFrom, error: (err as Error).message || String(err) });
    }
  });
}
