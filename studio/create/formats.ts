import type { Db } from "../../server/db/client";
import type { StudioDeps } from "../library/add";
import type { Project } from "../types";
import { getDiagrams, getInfographic } from "./projects";

export type DeriveFn = (deps: StudioDeps, project: Project, note: string | null) => Promise<void>;
export type ProduceFn = (deps: StudioDeps, project: Project) => Promise<void>;

// Whether the infographic or any diagram has been planned for this project.
export const hasSpecs = (db: Db, projectId: number): boolean => !!getInfographic(db, projectId) || getDiagrams(db, projectId).length > 0;

// Writes the infographic and diagram specs from the approved script (filled in by the infographic and diagram work).
export const deriveFormats: DeriveFn = async () => {};

// Renders, reviews and stores the infographic and diagram video.
export const produceFormats: ProduceFn = async () => {};
