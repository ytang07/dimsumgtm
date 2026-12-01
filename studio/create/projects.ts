import { json, now, parseJson, type Db } from "../../server/db/client";
import { getModel } from "../../server/providers/registry";
import { addUsage as sumUsage, ZERO_USAGE, type Usage } from "../../server/providers/types";
import { getSource } from "../library/store";
import { getBrand } from "../style/store";
import { FORMATS, type Angle, type Diagram, type Format, type Infographic, type PresetId, type Project, type ProjectState, type Slide } from "../types";
import { PRESETS, presetsFor } from "./presets";

// A request the user can fix; routes answer it with 400.
export class ProjectInputError extends Error {}

const toProject = (db: Db, r: any): Project => ({
  id: r.id, title: r.title, modelId: r.model_id, presets: parseJson<PresetId[]>(r.presets, []),
  sourceIds: db.prepare("select source_id from studio_project_sources where project_id = ? order by rowid").all(r.id).map((x: any) => x.source_id as number),
  state: r.state, failedFrom: r.failed_from, error: r.error, progress: r.progress, angles: parseJson<Angle[]>(r.angles, []), contextNote: r.context_note,
  chosenAngle: parseJson<Angle | null>(r.chosen_angle, null), usage: parseJson<Usage>(r.usage, ZERO_USAGE), ...formatFields(r), createdAt: r.created_at, updatedAt: r.updated_at,
});

const DEFAULT_FORMATS: Record<Format, boolean> = { carousel: true, infographic: true, diagram: true };
const FORMAT_LABEL: Record<Format, string> = { carousel: "Carousel", infographic: "Infographic", diagram: "Animated diagram" };
function formatFields(r: any) {
  const formats = { ...DEFAULT_FORMATS, ...parseJson<Partial<Record<Format, boolean>>>(r.formats, {}) };
  return { formats, pauseAfterCarousel: r.pause_after_carousel === 1, derivedStale: r.derived_stale === 1, diagramNote: r.diagram_note ?? null, notePending: r.note_pending === 1, voiceChars: r.voice_chars ?? 0 };
}

// Every ticked format needs a ticked size that serves it.
export function checkFormats(formats: Record<Format, boolean>, presets: PresetId[]): void {
  const on = FORMATS.filter((f) => formats[f]);
  if (!on.length) throw new ProjectInputError("Pick at least one format.");
  for (const f of on) if (!presetsFor(presets, f).length) throw new ProjectInputError(`${FORMAT_LABEL[f]} needs a size that serves it.`);
}

export function createProject(db: Db, input: { title?: string; sourceIds: number[]; modelId: number; presets?: PresetId[]; formats?: Partial<Record<Format, boolean>>; pauseAfterCarousel?: boolean }): Project {
  const ids = [...new Set(input.sourceIds)];
  if (!ids.length) throw new ProjectInputError("Pick at least one source.");
  const sources = ids.map((id) => {
    const s = getSource(db, id);
    if (!s) throw new ProjectInputError(`Source ${id} doesn't exist.`);
    if (s.status !== "ready") throw new ProjectInputError(`"${s.title || s.origin}" isn't ready yet (${s.status === "failed" ? `it failed: ${s.error}` : "still reading"}).`);
    return s;
  });
  if (!getModel(db, input.modelId)) throw new ProjectInputError(`Model ${input.modelId} doesn't exist.`);
  const presets = input.presets?.length ? [...new Set(input.presets)] : getBrand(db).settings.defaultPresets;
  const bad = presets.find((p) => !(p in PRESETS));
  if (bad) throw new ProjectInputError(`Unknown preset "${bad}".`);
  const formats = { ...DEFAULT_FORMATS, ...input.formats };
  checkFormats(formats, presets);
  const title = input.title?.trim() || sources[0].title || sources[0].origin;
  const t = now();
  const id = db.transaction(() => {
    const id = Number(
      db.prepare("insert into studio_projects (title, model_id, presets, formats, pause_after_carousel, state, created_at, updated_at) values (?, ?, ?, ?, ?, 'reading', ?, ?)")
        .run(title, input.modelId, json(presets), json(formats), input.pauseAfterCarousel ? 1 : 0, t, t)
        .lastInsertRowid,
    );
    const add = db.prepare("insert into studio_project_sources (project_id, source_id) values (?, ?)");
    ids.forEach((s) => add.run(id, s));
    return id;
  })();
  return getProject(db, id)!;
}

export function getProject(db: Db, id: number): Project | undefined {
  const r = db.prepare("select * from studio_projects where id = ? and user_id = 'local'").get(id);
  return r ? toProject(db, r) : undefined;
}

export function listProjects(db: Db): Project[] {
  return db.prepare("select * from studio_projects where user_id = 'local' order by updated_at desc, id desc").all().map((r) => toProject(db, r));
}

export type StatePatch = Partial<Pick<Project, "failedFrom" | "error" | "progress" | "angles" | "contextNote" | "chosenAngle">>;

// Progress, error and failedFrom belong to the state they're set with, so a new state clears them.
export function setState(db: Db, id: number, state: ProjectState, patch: StatePatch = {}): void {
  const sets = ["state = ?", "updated_at = ?", "progress = ?", "error = ?", "failed_from = ?"];
  const args: unknown[] = [state, now(), patch.progress ?? null, patch.error ?? null, patch.failedFrom ?? null];
  if (patch.angles !== undefined) { sets.push("angles = ?"); args.push(json(patch.angles)); }
  if (patch.contextNote !== undefined) { sets.push("context_note = ?"); args.push(patch.contextNote); }
  if (patch.chosenAngle !== undefined) { sets.push("chosen_angle = ?"); args.push(json(patch.chosenAngle)); }
  db.prepare(`update studio_projects set ${sets.join(", ")} where id = ? and user_id = 'local'`).run(...args, id);
}

export function setChosenAngle(db: Db, id: number, angle: Angle): void {
  db.prepare("update studio_projects set chosen_angle = ?, updated_at = ? where id = ? and user_id = 'local'").run(json(angle), now(), id);
}

const toSlide = (r: any): Slide => ({
  n: r.n, layout: r.layout, slots: parseJson(r.slots, {}), figureImageId: r.figure_image_id, take: r.take, claims: parseJson(r.claims, []),
  issues: parseJson(r.issues, []), changedInReview: !!r.changed_in_review,
});

// Slides carry no user_id; they are scoped through their project.
export function getSlides(db: Db, projectId: number): Slide[] {
  return db
    .prepare("select s.* from studio_slides s join studio_projects p on p.id = s.project_id where p.user_id = 'local' and s.project_id = ? order by s.n")
    .all(projectId)
    .map(toSlide);
}

export function saveSlides(db: Db, projectId: number, slides: Slide[]): Slide[] {
  db.transaction(() => {
    if (!getProject(db, projectId)) throw new Error(`No project ${projectId}`);
    db.prepare("delete from studio_slides where project_id = ?").run(projectId);
    const add = db.prepare(
      "insert into studio_slides (project_id, n, layout, slots, figure_image_id, take, claims, issues, changed_in_review) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    slides.forEach((s, i) => add.run(projectId, i + 1, s.layout, json(s.slots), s.figureImageId, s.take, json(s.claims), json(s.issues), s.changedInReview ? 1 : 0));
  })();
  return getSlides(db, projectId);
}

export function addUsage(db: Db, id: number, usage: Usage): void {
  db.transaction(() => {
    const p = getProject(db, id);
    if (p) db.prepare("update studio_projects set usage = ? where id = ?").run(json(sumUsage(p.usage, usage)), id);
  })();
}

export function addCheckin(db: Db, projectId: number, checkin: number, comment: string): void {
  db.prepare("insert into studio_checkins (project_id, checkin, comment, created_at) values (?, ?, ?, ?)").run(projectId, checkin, comment, now());
}

export type OutputFormat = Format | "slides";
export interface Output { id: number; preset: PresetId; kind: "png" | "pdf" | "preview" | "mp4" | "gif" | "infographic" | "diagram-still" | "diagram-slide" | "mp3"; format: OutputFormat | null; slideN: number | null; diagramN: number | null; note: string | null; createdAt: number }
export function getOutputs(db: Db, projectId: number): Output[] {
  return getOutputFiles(db, projectId).map(({ path: _path, ...o }) => o);
}

export function latestModelId(db: Db): number | null {
  const r = db.prepare("select model_id from studio_projects where user_id = 'local' order by created_at desc, id desc limit 1").get() as { model_id: number } | undefined;
  return r?.model_id ?? null;
}

export function setPresets(db: Db, id: number, presets: PresetId[]): void {
  db.prepare("update studio_projects set presets = ?, updated_at = ? where id = ? and user_id = 'local'").run(json(presets), now(), id);
}

export function setFormats(db: Db, id: number, formats: Record<Format, boolean>): void {
  db.prepare("update studio_projects set formats = ?, updated_at = ? where id = ? and user_id = 'local'").run(json(formats), now(), id);
}

// The infographic and diagrams were made from an earlier script.
export function setStale(db: Db, id: number, stale: boolean): void {
  db.prepare("update studio_projects set derived_stale = ? where id = ? and user_id = 'local'").run(stale ? 1 : 0, id);
}

export function setDiagramNote(db: Db, id: number, note: string | null): void {
  db.prepare("update studio_projects set diagram_note = ? where id = ? and user_id = 'local'").run(note, id);
}

// Continue's comment hasn't been applied yet: a retry applies it again.
export function addVoiceChars(db: Db, id: number, chars: number): void {
  db.prepare("update studio_projects set voice_chars = voice_chars + ? where id = ? and user_id = 'local'").run(chars, id);
}

export function setNotePending(db: Db, id: number, pending: boolean): void {
  db.prepare("update studio_projects set note_pending = ? where id = ? and user_id = 'local'").run(pending ? 1 : 0, id);
}

export function getInfographic(db: Db, projectId: number): Infographic | null {
  const r = db.prepare("select infographic from studio_projects where id = ? and user_id = 'local'").get(projectId) as { infographic: string | null } | undefined;
  return parseJson<Infographic | null>(r?.infographic, null);
}

export function saveInfographic(db: Db, projectId: number, info: Infographic | null): void {
  db.prepare("update studio_projects set infographic = ?, updated_at = ? where id = ? and user_id = 'local'").run(info ? json(info) : null, now(), projectId);
}

// Diagrams planned before posts existed have no hook, answer or placement: their title, last caption and claim stand in.
function withDefaults(d: Diagram): Diagram {
  const last = d.steps.at(-1);
  const blank: Diagram["answerClaim"] = { text: d.title, kind: "fact", passageIds: [], status: "traced", reason: null, keptAt: null };
  const narration = d.narration ?? { intro: "", steps: d.steps.map(() => ""), outro: "", edited: [false, ...d.steps.map(() => false), false], notes: [] };
  return { ...d, hook: d.hook ?? d.title, answer: d.answer ?? last?.caption ?? d.title, answerClaim: d.answerClaim ?? last?.claim ?? blank, placeAfter: d.placeAfter ?? null, narration, voice: d.voice ?? null };
}

export function getDiagrams(db: Db, projectId: number): Diagram[] {
  return db
    .prepare("select d.* from studio_diagrams d join studio_projects p on p.id = d.project_id where p.user_id = 'local' and d.project_id = ? order by d.n")
    .all(projectId)
    .map((r: any) => withDefaults({ ...parseJson<Omit<Diagram, "n" | "issues">>(r.spec, {} as any), n: r.n, issues: parseJson<string[]>(r.issues, []) }));
}

// Replaces the project's diagrams, numbered in order.
export function saveDiagrams(db: Db, projectId: number, diagrams: Diagram[]): Diagram[] {
  db.transaction(() => {
    db.prepare("delete from studio_diagrams where project_id = ?").run(projectId);
    const add = db.prepare("insert into studio_diagrams (project_id, n, spec, source_image_id, issues) values (?, ?, ?, ?, ?)");
    diagrams.forEach(({ n: _n, issues, ...spec }, i) => add.run(projectId, i + 1, json(spec), spec.sourceImageId, json(issues)));
  })();
  return getDiagrams(db, projectId);
}

// Progress text alone, or null to clear it.
export function setProgress(db: Db, id: number, progress: string | null): void {
  db.prepare("update studio_projects set progress = ? where id = ? and user_id = 'local'").run(progress, id);
}

export type OutputFile = Output & { path: string };
export function getOutputFiles(db: Db, projectId: number): OutputFile[] {
  return db
    .prepare("select o.* from studio_outputs o join studio_projects p on p.id = o.project_id where p.user_id = 'local' and o.project_id = ? order by o.preset, o.kind, o.slide_n")
    .all(projectId)
    .map((r: any) => ({ id: r.id, preset: r.preset, kind: r.kind, format: r.format ?? null, slideN: r.slide_n, diagramN: r.diagram_n ?? null, note: r.note ?? null, createdAt: r.created_at, path: r.path }));
}

// On boot nothing is running, so any project or source still marked as working was cut off.
export function recoverStudio(db: Db): number {
  return db.transaction(() => {
    db.prepare("update studio_sources set status = 'failed', error = 'Agent Hub stopped while reading this. Press Refresh.' where status = 'reading' and user_id = 'local'").run();
    // A finished project that was making its video in the background (after a diagram redo) keeps everything else; the video needs making again.
    db.prepare(
      "update studio_projects set progress = 'Video failed: Agent Hub stopped while making the video.' where state in ('review', 'done') and (progress like 'Making the video%' or progress like 'Checking the diagrams%' or progress like 'Fixing diagram%') and user_id = 'local'",
    ).run();
    return db
      .prepare(
        "update studio_projects set failed_from = state, state = 'failed', progress = null, error = 'Agent Hub stopped while this was running. Press Retry.', updated_at = ? where state in ('reading', 'scripting', 'rendering', 'deriving', 'producing') and user_id = 'local'",
      )
      .run(now()).changes;
  })();
}
