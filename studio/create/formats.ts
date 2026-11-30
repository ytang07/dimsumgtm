import { mkdirSync, renameSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { now, type Db } from "../../server/db/client";
import { getModel } from "../../server/providers/registry";
import type { StudioDeps } from "../library/add";
import { getImages } from "../library/store";
import { getBrand, listRules } from "../style/store";
import type { Infographic, Project } from "../types";
import { deriveDiagrams } from "./diagrams";
import { deriveInfographic, reviseInfographic } from "./infographic";
import { presetsFor } from "./presets";
import { getDiagrams, getInfographic, getOutputFiles, getSlides, saveDiagrams, saveInfographic, setProgress } from "./projects";
import type { FitReport } from "./render";
import { infographicIssues, reportOnly, reviewInfographic } from "./review";
import { outDir, projectDir, resolvers, scriptCtx, trackedProvider } from "./runner";

export type DeriveFn = (deps: StudioDeps, project: Project, note: string | null) => Promise<void>;
export type ProduceFn = (deps: StudioDeps, project: Project) => Promise<void>;

const MAX_FIX_ROUNDS = 2;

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
  if (project.formats.diagram) {
    setProgress(db, project.id, "Planning the diagrams");
    const vision = getModel(db, project.modelId)?.caps.vision !== false;
    saveDiagrams(db, project.id, await deriveDiagrams(provider, ctx, slides, getImages(db, project.sourceIds), note, vision));
  } else saveDiagrams(db, project.id, []);
};

// Renders, reviews and stores the infographic and diagram video.
export const produceFormats: ProduceFn = async (deps, project) => {
  if (project.formats.infographic && getInfographic(deps.db, project.id)) await makeInfographic(deps, project, "full");
};

const pagesRenderer = async (deps: StudioDeps) => deps.renderInfographic ?? (await import("./render")).renderInfographic;

// Swaps a format's output rows and files for freshly staged ones; files nothing points at any more go.
export function replaceOutputs(db: Db, projectId: number, kinds: string[], rows: { preset: string; kind: string; format: string; slideN?: number | null; path: string; note?: string | null }[]): void {
  const old = getOutputFiles(db, projectId).filter((o) => kinds.includes(o.kind));
  const keep = new Set(rows.map((r) => r.path));
  db.transaction(() => {
    db.prepare(`delete from studio_outputs where project_id = ? and kind in (${kinds.map(() => "?").join(", ")})`).run(projectId, ...kinds);
    const add = db.prepare("insert into studio_outputs (project_id, preset, kind, format, slide_n, path, note, created_at) values (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const r of rows) add.run(projectId, r.preset, r.kind, r.format, r.slideN ?? null, r.path, r.note ?? null, now());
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
