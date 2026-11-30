import type { Db } from "../../server/db/client";
import type { ModelProvider } from "../../server/providers/types";
import type { StudioDeps } from "../library/add";
import { getImages, getPassages, getSource } from "../library/store";
import { getBrand, listRules } from "../style/store";
import type { Angle, Project, ProjectState, Source } from "../types";
import { proposeAngles } from "./angles";
import { buildSourceContext } from "./context";
import { addUsage, getProject, saveSlides, setState } from "./projects";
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

// One stage at a time per project, in this process.
const running = new Map<number, Promise<void>>();
export const isBusy = (projectId: number) => running.has(projectId);
export const whenIdle = (projectId: number): Promise<void> => running.get(projectId) ?? Promise.resolve();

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

async function script(deps: StudioDeps, project: Project, opts: StageOpts) {
  const { db } = deps;
  if (!project.chosenAngle) throw new Error("Pick an angle first.");
  const { sources, passages, images, text } = loadSources(db, project);
  const ctx: ScriptCtx = {
    sourceText: text, rules: listRules(db), settings: getBrand(db).settings, sources, note: opts.note,
    passageIds: new Set(passages.map((p) => p.id)), imageIds: new Set(images.map((i) => i.id)), passages: new Map(passages.map((p) => [p.id, p])),
  };
  saveSlides(db, project.id, await writeScript(trackedProvider(deps, project.id), ctx, project.chosenAngle));
  setState(db, project.id, "script");
}

async function render(_deps: StudioDeps, _project: Project, _opts: StageOpts) {
  throw new Error("Rendering isn't available yet.");
}

const STAGES: Record<Stage, (deps: StudioDeps, project: Project, opts: StageOpts) => Promise<void>> = { angles, script, render };

// Resolves once the stage has finished or failed; a failure is stored on the project, not thrown.
export async function runStage(deps: StudioDeps, projectId: number, stage: Stage, opts: StageOpts = {}): Promise<void> {
  if (running.has(projectId)) throw new BusyError();
  const { db } = deps;
  const task = (async () => {
    const project = getProject(db, projectId);
    if (!project) return;
    setState(db, projectId, WORKING[stage], { progress: PROGRESS[stage] });
    try {
      await STAGES[stage](deps, project, opts);
    } catch (err) {
      setState(db, projectId, "failed", { failedFrom: WORKING[stage], error: (err as Error).message || String(err) });
    }
  })().finally(() => running.delete(projectId));
  running.set(projectId, task);
  return task;
}
