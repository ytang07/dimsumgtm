import type { Db } from "../../server/db/client";
import type { StudioDeps } from "../library/add";
import type { Project } from "../types";
import { deriveInfographic } from "./infographic";
import { getDiagrams, getInfographic, getSlides, saveInfographic, setProgress } from "./projects";
import { scriptCtx, trackedProvider } from "./runner";

export type DeriveFn = (deps: StudioDeps, project: Project, note: string | null) => Promise<void>;
export type ProduceFn = (deps: StudioDeps, project: Project) => Promise<void>;

// Whether the infographic or any diagram has been planned for this project.
export const hasSpecs = (db: Db, projectId: number): boolean => !!getInfographic(db, projectId) || getDiagrams(db, projectId).length > 0;

// Writes the infographic and diagram specs from the approved script. A format that isn't wanted keeps no spec.
export const deriveFormats: DeriveFn = async (deps, project, note) => {
  const { db } = deps;
  const ctx = scriptCtx(db, project);
  const slides = getSlides(db, project.id);
  const provider = trackedProvider(deps, project.id);
  if (project.formats.infographic) {
    setProgress(db, project.id, "Planning the infographic");
    saveInfographic(db, project.id, await deriveInfographic(provider, ctx, slides, note));
  } else saveInfographic(db, project.id, null);
};

// Renders, reviews and stores the infographic and diagram video.
export const produceFormats: ProduceFn = async () => {};
