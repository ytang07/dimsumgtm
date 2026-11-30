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
import { addUsage, getOutputFiles, getProject, getSlides, saveSlides, setProgress, setState } from "./projects";
import type { FitReport, RenderedSlide, RenderInput } from "./render";
import { CHECK_SOURCE, deterministicIssues, reportOnly, reviewSlides, type Problem } from "./review";
import { reviseSlides, RevisionRefusedError, writeScript, type ScriptCtx } from "./script";

export type Stage = "angles" | "script" | "render";
export type StageOpts = { feedback?: { comment: string; previous: Angle[] }; note?: string };

export class BusyError extends Error {
  constructor() {
    super("This project is already working on a step.");
  }
}

const WORKING: Record<Stage, ProjectState> = { angles: "reading", script: "scripting", render: "rendering" };
const PROGRESS: Record<Stage, string> = { angles: "Reading the sources", script: "Writing the script", render: "Rendering slides" };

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
  setState(db, project.id, "script");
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
const projectDir = (deps: StudioDeps, projectId: number) => join(studioPaths(deps.config.studioDir).projects, String(projectId));
const outDir = (deps: StudioDeps, projectId: number) => join(projectDir(deps, projectId), "out");
const renderer = async (deps: StudioDeps) => deps.render ?? (await import("./render")).renderSlides;
const animator = async (deps: StudioDeps) => deps.animate ?? (await import("./render")).renderAnimation;
const ANIMATION = "kind in ('mp4', 'gif')";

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
  const { assemblePdf } = await import("./render");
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
  const rows: { preset: PresetId; kind: "png" | "pdf"; n: number | null; path: string }[] = [];
  for (const [preset, done] of rendered) {
    const pngs = [...done.values()].filter((r) => r.n <= slideCount).sort((a, b) => a.n - b.n);
    rows.push(...pngs.map((r) => ({ preset, kind: "png" as const, n: r.n, path: r.path })));
    if (PRESETS[preset].pdf) {
      const path = join(dir, `${preset}.pdf`);
      await assemblePdf(pngs.map((r) => r.path), path);
      rows.push({ preset, kind: "pdf", n: null, path });
    }
  }
  db.transaction(() => {
    db.prepare("delete from studio_outputs where project_id = ? and kind in ('png', 'pdf')").run(projectId);
    const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, created_at) values (?, ?, ?, 'carousel', ?, ?, ?)");
    rows.forEach((r) => add.run(projectId, r.preset, r.kind, r.n, r.path, now()));
  })();
  const keep = new Set([...rows.map((r) => r.path), ...animationPaths(db, projectId)]);
  for (const f of readdirSync(dir)) if (!keep.has(join(dir, f))) rmSync(join(dir, f), { force: true });
}

const animationPaths = (db: Db, projectId: number) => getOutputFiles(db, projectId).filter((o) => o.kind === "mp4" || o.kind === "gif").map((o) => o.path);

// An animation of slides that have since changed would be out of date, so it goes.
function dropAnimation(db: Db, projectId: number): void {
  const paths = animationPaths(db, projectId);
  db.prepare(`delete from studio_outputs where project_id = ? and ${ANIMATION}`).run(projectId);
  for (const p of paths) rmSync(p, { force: true });
}

/**
 * Renders the MP4 and GIF of the project's slides at its first preset and swaps them in. Runs inside the caller's project lock.
 * Never throws: on failure the previous animation stays and the returned message (also left in progress) says why.
 */
export async function animateProject(deps: StudioDeps, projectId: number): Promise<string | null> {
  const { db } = deps;
  const project = getProject(db, projectId);
  if (!project) return null;
  const preset = project.presets[0];
  try {
    setProgress(db, projectId, "Animating (0%)");
    const animate = await animator(deps);
    const dir = outDir(deps, projectId);
    const staging = join(projectDir(deps, projectId), "staging-animation");
    rmSync(staging, { recursive: true, force: true });
    try {
      let shown = 0;
      const made = await animate({
        slides: getSlides(db, projectId), kit: getBrand(db).kit, preset, outDir: staging, motion: getBrand(db).settings.motion, ...resolvers(db),
        onProgress: (share) => {
          const pct = Math.floor(share * 100);
          if (pct >= shown + 5) setProgress(db, projectId, `Animating (${(shown = pct)}%)`);
        },
      });
      dropAnimation(db, projectId);
      mkdirSync(dir, { recursive: true });
      const files = { mp4: join(dir, basename(made.mp4)), gif: join(dir, basename(made.gif)) };
      renameSync(made.mp4, files.mp4);
      renameSync(made.gif, files.gif);
      const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, note, created_at) values (?, ?, ?, 'slides', null, ?, ?, ?)");
      db.transaction(() => {
        add.run(projectId, preset, "mp4", files.mp4, null, now());
        add.run(projectId, preset, "gif", files.gif, made.gifNote, now());
      })();
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
    setProgress(db, projectId, null);
    return null;
  } catch (err) {
    // The previous animation (if any) is still of these slides: callers drop it first whenever the slides change.
    const failure = `Animation failed: ${(err as Error).message || String(err)}`;
    setProgress(db, projectId, failure);
    return failure;
  }
}

// After the slides changed, the old animation is out of date: it goes, and a fresh one is made when the project wants one.
async function refreshAnimation(deps: StudioDeps, project: Project): Promise<void> {
  dropAnimation(deps.db, project.id);
  if (project.animate) await animateProject(deps, project.id);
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

async function render(deps: StudioDeps, project: Project, _opts: StageOpts) {
  const { db } = deps;
  const id = project.id;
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
      const before = new Set(slides.map(contentKey));
      slides = saveSlides(db, id, next.map((s) => (changed.has(s.n) && !before.has(contentKey(s)) ? { ...s, changedInReview: true } : s)));
      await renderInto(deps, staging, slides, rendered, changed);
      setProgress(db, id, "Checking the slides");
      problems = await reviewAll(deps, provider, vision, slides, rendered);
    }

    slides = saveSlides(db, id, slides.map((s) => withSourceNote(s, problems.filter((p) => p.n === s.n).map((p) => p.issue))));
    await writeOutputs(deps, id, slides.length, rendered, staging);
  });
  // The PNGs and PDF stand on their own: check-in 3 opens now, and the animation follows (a failure is shown there, not as a failed render).
  setState(db, id, "review");
  await refreshAnimation(deps, project);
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
    if (changed.size) dropAnimation(db, project.id); // out of date now; made again in the background, after the redo returns
    await writeOutputs(deps, project.id, saved.length, rendered, staging);
    return saved;
  });
  return saved;
}

// Animates in the background under the project lock, unless the project wants no animation, is busy, or (without `again`) already has one.
export function startAnimation(deps: StudioDeps, projectId: number, again = false): boolean {
  const project = getProject(deps.db, projectId);
  if (!project?.animate || isBusy(projectId) || (!again && animationPaths(deps.db, projectId).length)) return false;
  void exclusive(projectId, () => animateProject(deps, projectId)).catch(() => {});
  return true;
}

const STAGES: Record<Stage, (deps: StudioDeps, project: Project, opts: StageOpts) => Promise<void>> = { angles, script, render };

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
      setState(db, projectId, "failed", { failedFrom: WORKING[stage], error: (err as Error).message || String(err) });
    }
  });
}
