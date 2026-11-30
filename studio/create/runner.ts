import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { now, type Db } from "../../server/db/client";
import type { ModelProvider } from "../../server/providers/types";
import type { StudioDeps } from "../library/add";
import { getAsset } from "../assets";
import { getImages, getPassages, getSource } from "../library/store";
import { studioPaths } from "../paths";
import { getBrand, listRules } from "../style/store";
import type { Angle, Project, ProjectState, Source } from "../types";
import { proposeAngles } from "./angles";
import { buildSourceContext } from "./context";
import { addUsage, getProject, getSlides, saveSlides, setState } from "./projects";
import type { RenderInput } from "./render";
import { writeScript, type ScriptCtx } from "./script";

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

// Rough previews of the project's first preset. They're optional: a failure is noted in progress and the project stays at check-in 2.
export async function renderPreviews(deps: StudioDeps, projectId: number): Promise<void> {
  const { db } = deps;
  try {
    const project = getProject(db, projectId);
    if (!project) return;
    const outDir = join(studioPaths(deps.config.studioDir).projects, String(projectId), "previews");
    mkdirSync(outDir, { recursive: true });
    const render = deps.render ?? (await import("./render")).renderSlides;
    const done = await render({ slides: getSlides(db, projectId), kit: getBrand(db).kit, preset: project.presets[0], outDir, scale: 0.4, ...resolvers(db) });
    db.transaction(() => {
      db.prepare("delete from studio_outputs where project_id = ? and kind = 'preview'").run(projectId);
      const add = db.prepare("insert into studio_outputs (project_id, preset, kind, slide_n, path, created_at) values (?, ?, 'preview', ?, ?, ?)");
      done.forEach((r) => add.run(projectId, project.presets[0], r.n, r.path, now()));
    })();
    const keep = new Set(done.map((r) => r.path));
    for (const f of readdirSync(outDir)) if (!keep.has(join(outDir, f))) rmSync(join(outDir, f), { force: true });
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

async function render(_deps: StudioDeps, _project: Project, _opts: StageOpts) {
  throw new Error("Rendering isn't available yet.");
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
