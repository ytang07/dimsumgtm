import { createReadStream, existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename } from "node:path";
import { zipSync, type Zippable } from "fflate";
import type { FastifyInstance, FastifyReply } from "fastify";
import { now } from "../../server/db/client";
import type { StudioDeps } from "../library/add";
import { applyExtracted, extractRules } from "../style/rules";
import { listRules, type Rule } from "../style/store";
import { FORMATS, type Format, type PresetId, type Project, type ProjectState, type Slide } from "../types";
import { PRESETS } from "./presets";
import { addCheckin, checkFormats, createProject, getOutputFiles, getOutputs, getProject, getSlides, listProjects, ProjectInputError, saveSlides, saveDiagrams, saveInfographic, setStale, setChosenAngle, setProgress, setDiagramNote, setFormats, setNotePending, getInfographic, getDiagrams, setPresets, setState, type Output } from "./projects";
import { getModel } from "../../server/providers/registry";
import { getImages } from "../library/store";
import { reviseDiagram } from "./diagrams";
import { mainSequence, makeDecks } from "./decks";
import { checkDiagrams, hasSpecs, makeDiagramVideo, makeInfographic, narrate, planDiagrams } from "./formats";
import { reviseInfographic } from "./infographic";
import { draftFromOutputs } from "./publish";
import { listPieces } from "./pieces";
import { pieceContent, scriptCaption, suggestHashtags, writeCaption } from "./caption";
import { BusyError, PLAN_FAILED, exclusive, isBusy, projectDir, redoSlide, runStage, schedulePreviews, scriptCtx, trackedProvider, type Stage, type StageOpts } from "./runner";
import { carryKept, reviseSlides, SlidesInput, toSlides, withCredits } from "./script";
import { zodProblem } from "./tool";
import { checkSlides, headingOf } from "./trace";

const BUSY = "This project is already working on a step.";

// Stages run in the background; their failures are stored on the project.
const MIME: Record<Output["kind"], string> = { png: "image/png", preview: "image/png", pdf: "application/pdf", mp4: "video/mp4", gif: "image/gif", infographic: "image/png", "diagram-still": "image/png", "diagram-slide": "image/png", mp3: "audio/mpeg" };

const start = (deps: StudioDeps, id: number, stage: Stage, opts?: StageOpts) => void runStage(deps, id, stage, opts).catch(() => {});

const anglesContext = (p: Project) =>
  `Check-in 1 (angles) for the carousel "${p.title}". Angles shown:\n${p.angles.map((a, i) => `${i + 1}. ${a.hook} (for ${a.audience}): ${a.argument}`).join("\n")}`;

const scriptContext = (p: Project, slides: Slide[]) =>
  `Check-in 2 (script) for the carousel "${p.title}". Slides shown:\n${slides.map((s) => `${s.n}. ${s.layout}: ${headingOf(s)}`).join("\n")}`;

const reviewContext = (p: Project, slides: Slide[], n: number) =>
  `Check-in 3 (finished slides) for the carousel "${p.title}". Yujian is commenting on slide ${n}. Slides:\n${slides.map((s) => `${s.n}. ${s.layout}: ${headingOf(s)}`).join("\n")}`;

const RETRY: Partial<Record<ProjectState, Stage>> = { reading: "angles", scripting: "script", rendering: "render", deriving: "derive", producing: "produce" };
const slug = (title: string) => title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "carousel";

const plural = (k: number) => `${k} claim${k === 1 ? " is" : "s are"}`;

export async function projectRoutes(app: FastifyInstance, deps: StudioDeps) {
  const { db } = deps;

  app.post<{ Body: { title?: string; sourceIds?: unknown; modelId?: unknown; presets?: unknown; formats?: unknown; pauseAfterCarousel?: unknown } }>("/api/studio/projects", async (req, reply) => {
    const b = req.body ?? {};
    const sourceIds = Array.isArray(b.sourceIds) ? b.sourceIds.map(Number).filter(Number.isFinite) : [];
    const modelId = Number(b.modelId);
    if (!Number.isFinite(modelId)) return reply.code(400).send({ error: "Pick a model." });
    if (b.presets !== undefined && !Array.isArray(b.presets)) return reply.code(400).send({ error: "presets must be a list" });
    const formats = b.formats;
    if (formats !== undefined && (typeof formats !== "object" || formats === null || Object.entries(formats).some(([k, v]) => !(FORMATS as string[]).includes(k) || typeof v !== "boolean")))
      return reply.code(400).send({ error: "formats must map carousel, infographic and diagram to true or false" });
    if (b.pauseAfterCarousel !== undefined && typeof b.pauseAfterCarousel !== "boolean") return reply.code(400).send({ error: "pauseAfterCarousel must be true or false" });
    try {
      const project = createProject(db, { title: typeof b.title === "string" ? b.title : undefined, sourceIds, modelId, presets: b.presets as PresetId[] | undefined, formats: formats as Partial<Record<Format, boolean>> | undefined, pauseAfterCarousel: b.pauseAfterCarousel });
      start(deps, project.id, "angles");
      return project;
    } catch (err) {
      if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  app.get("/api/studio/projects", async () => listProjects(db));

  app.get<{ Params: { id: string } }>("/api/studio/projects/:id", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    return { ...project, busy: isBusy(project.id), slides: getSlides(db, project.id), outputs: getOutputs(db, project.id), infographic: getInfographic(db, project.id), diagrams: getDiagrams(db, project.id) };
  });

  app.post<{ Params: { id: string }; Body: { pick?: unknown; comment?: unknown; more?: unknown } }>("/api/studio/projects/:id/angles", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    if (isBusy(project.id)) return reply.code(409).send({ error: BUSY });
    const b = req.body ?? {};
    const comment = typeof b.comment === "string" ? b.comment.trim() : "";
    const pick = b.pick;
    // A late answer must not replace a script that's already written.
    if (project.state !== "angles" || !project.angles.length) return reply.code(409).send({ error: "There are no angles to answer right now." });
    if (pick !== undefined && !(typeof pick === "number" && Number.isInteger(pick) && project.angles[pick])) return reply.code(400).send({ error: "Pick angle 1, 2 or 3." });
    if (pick === undefined && !comment && b.more !== true) return reply.code(400).send({ error: "Pick an angle, comment, or ask for more angles." });

    let savedRules: Rule[] = [];
    let pieceOnly = "";
    if (!comment && pick === undefined) addCheckin(db, project.id, 1, "More angles");
    if (comment) {
      addCheckin(db, project.id, 1, comment);
      try {
        const extracted = await extractRules(trackedProvider(deps, project.id), comment, listRules(db), anglesContext(project));
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 1 });
        pieceOnly = extracted.pieceOnly.trim();
      } catch (err) {
        return reply.code(502).send({ error: (err as Error).message });
      }
      if (isBusy(project.id)) return reply.code(409).send({ error: BUSY });
    }

    if (typeof pick === "number") {
      setChosenAngle(db, project.id, project.angles[pick]);
      start(deps, project.id, "script", { note: pieceOnly || undefined });
    } else {
      start(deps, project.id, "angles", { feedback: { comment: pieceOnly || "More angles, different from these.", previous: project.angles } });
    }
    return { project: getProject(db, project.id), savedRules };
  });

  // Check-in 2 actions need the script to be open and nothing else running on the project.
  const atScript = (id: number, reply: FastifyReply): Project | undefined => {
    const project = getProject(db, id);
    if (!project) return void reply.code(404).send({ error: "Not found" });
    if (project.state !== "script") return void reply.code(409).send({ error: "The script isn't open for changes right now." });
    if (isBusy(project.id)) return void reply.code(409).send({ error: BUSY });
    return project;
  };

  app.put<{ Params: { id: string }; Body: { slides?: unknown } }>("/api/studio/projects/:id/slides", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    const input = SlidesInput.safeParse(req.body?.slides);
    if (!input.success) return reply.code(400).send({ error: zodProblem(input.error) });
    const ctx = scriptCtx(db, project);
    const parsed = toSlides(input.data, ctx);
    if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
    const slides = carryKept(getSlides(db, project.id), input.data.map((s) => s.n), parsed.value);
    const saved = saveSlides(db, project.id, checkSlides(withCredits(slides, ctx.sources), ctx.passages));
    schedulePreviews(deps, project.id);
    if (getDiagrams(db, project.id).length) setStale(db, project.id, true); // the diagrams came from the script before this edit
    return { slides: saved };
  });

  app.post<{ Params: { id: string; n: string }; Body: { claim?: unknown } }>("/api/studio/projects/:id/slides/:n/keep", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    const i = req.body?.claim;
    if (typeof i !== "number" || !Number.isInteger(i)) return reply.code(400).send({ error: "claim must be the claim's index on the slide" });
    const slides = getSlides(db, project.id);
    const slide = slides.find((s) => s.n === Number(req.params.n));
    const claim = slide?.claims[i];
    if (!slide || !claim) return reply.code(404).send({ error: "Not found" });
    if (claim.status !== "flagged") return reply.code(409).send({ error: "Only a flagged claim can be kept." });
    slide.claims[i] = { ...claim, status: "kept", keptAt: now() };
    return { slides: saveSlides(db, project.id, slides) };
  });

  app.post<{ Params: { id: string }; Body: { comment?: unknown } }>("/api/studio/projects/:id/comment", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (!comment) return reply.code(400).send({ error: "Write a comment first." });
    addCheckin(db, project.id, 2, comment);
    let savedRules: Rule[] = [];
    try {
      return await exclusive(project.id, async () => {
        const provider = trackedProvider(deps, project.id);
        const slides = getSlides(db, project.id);
        const extracted = await extractRules(provider, comment, listRules(db), scriptContext(project, slides));
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 2 });
        const pieceOnly = extracted.pieceOnly.trim();
        if (pieceOnly) {
          saveSlides(db, project.id, await reviseSlides(provider, scriptCtx(db, project), slides, pieceOnly, "all"));
          schedulePreviews(deps, project.id);
          if (getDiagrams(db, project.id).length) setStale(db, project.id, true);
        }
        return { slides: getSlides(db, project.id), savedRules };
      });
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
  });

  // Check-in 2: plan the diagrams and their narration again from the current script.
  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/diagrams/plan", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    void exclusive(project.id, async () => {
      try {
        await planDiagrams(deps, project, null);
        setStale(db, project.id, false);
        // Clears only planning's own messages, not, say, a previews note.
        const now = getProject(db, project.id)?.progress ?? "";
        if (now.startsWith("Planning the diagrams")) setProgress(db, project.id, null);
      } catch (err) {
        setProgress(db, project.id, `${PLAN_FAILED}${(err as Error).message || String(err)}`);
      }
    }).catch(() => {});
    return { ...getProject(db, project.id)!, busy: true };
  });

  // Check-in 2: Yujian's own narration lines. A line he changes is marked as his, and nothing rewrites it.
  app.put<{ Params: { id: string; n: string }; Body: { intro?: unknown; steps?: unknown; outro?: unknown } }>("/api/studio/projects/:id/diagrams/:n/narration", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    const diagrams = getDiagrams(db, project.id);
    const d = diagrams.find((x) => x.n === Number(req.params.n));
    if (!d) return reply.code(404).send({ error: "Not found" });
    const b = req.body ?? {};
    const str = (v: unknown) => typeof v === "string" && v.trim().length > 0;
    if (b.intro !== undefined && !str(b.intro)) return reply.code(400).send({ error: "The intro can't be empty." });
    if (b.outro !== undefined && !str(b.outro)) return reply.code(400).send({ error: "The outro can't be empty." });
    if (b.steps !== undefined && (!Array.isArray(b.steps) || b.steps.length !== d.steps.length || !b.steps.every(str)))
      return reply.code(400).send({ error: `Give one line for each of the ${d.steps.length} steps.` });
    const n = d.narration;
    const old = [n.intro, ...n.steps, n.outro];
    const next = [b.intro !== undefined ? String(b.intro).trim() : n.intro, ...(b.steps !== undefined ? (b.steps as string[]).map((x) => x.trim()) : n.steps), b.outro !== undefined ? String(b.outro).trim() : n.outro];
    const edited = old.map((t, i) => n.edited[i] || t !== next[i]);
    const saved = saveDiagrams(db, project.id, diagrams.map((x) => (x.n === d.n ? { ...x, narration: { ...n, intro: next[0], steps: next.slice(1, -1), outro: next.at(-1)!, edited } } : x)));
    return { diagrams: saved };
  });

  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/approve", async (req, reply) => {
    const project = atScript(Number(req.params.id), reply);
    if (!project) return;
    const flagged = getSlides(db, project.id).flatMap((s) => s.claims.filter((c) => c.status === "flagged").map((c) => ({ n: s.n, claim: c.text })));
    if (flagged.length) return reply.code(409).send({ error: `${plural(flagged.length)} still flagged`, flagged });
    start(deps, project.id, "render");
    return getProject(db, project.id);
  });

  app.get<{ Params: { id: string; n: string } }>("/api/studio/projects/:id/previews/:n", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    const row = project
      ? (db.prepare("select path from studio_outputs where project_id = ? and kind = 'preview' and slide_n = ? order by id desc limit 1").get(project.id, Number(req.params.n)) as { path: string } | undefined)
      : undefined;
    if (!row || !existsSync(row.path)) return reply.code(404).send({ error: "Not found" });
    return reply.type("image/png").send(createReadStream(row.path));
  });
  // Actions on a project that must not be working on anything.
  const idle = (id: number, reply: FastifyReply, states: ProjectState[], wrong: string): Project | undefined => {
    const project = getProject(db, id);
    if (!project) return void reply.code(404).send({ error: "Not found" });
    if (isBusy(project.id)) return void reply.code(409).send({ error: BUSY });
    if (!states.includes(project.state)) return void reply.code(409).send({ error: wrong });
    return project;
  };

  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/retry", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["failed"], "Only a failed project can be retried.");
    if (!project) return;
    const stage = project.failedFrom && RETRY[project.failedFrom];
    if (!stage) return reply.code(409).send({ error: "This project can't tell which step to retry." });
    // A project with no carousel slides yet failed on its first run (planning comes first now): retry runs it from the start,
    // pause included. One whose carousel exists failed while re-rendering. A comment Continue couldn't apply is applied again.
    const firstRun = project.formats.carousel && !getOutputFiles(db, project.id).some((o) => o.kind === "png" && o.format === "carousel");
    if (firstRun && (stage === "render" || stage === "derive")) start(deps, project.id, "render");
    else start(deps, project.id, stage, stage === "render" ? { rerender: true } : {});
    return getProject(db, project.id);
  });

  app.post<{ Params: { id: string; n: string }; Body: { comment?: unknown } }>("/api/studio/projects/:id/slides/:n/redo", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Slides can only be redone at check-in 3.");
    if (!project) return;
    const n = Number(req.params.n);
    const slides = getSlides(db, project.id);
    if (!slides.some((s) => s.n === n)) return reply.code(404).send({ error: "Not found" });
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (!comment) return reply.code(400).send({ error: "Say what to change on this slide." });
    addCheckin(db, project.id, 3, comment);
    let savedRules: Rule[] = [];
    try {
      return await exclusive(project.id, async () => {
        const extracted = await extractRules(trackedProvider(deps, project.id), comment, listRules(db), reviewContext(project, slides, n));
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 3 });
        // A comment that's only a standing rule still applies to this slide.
        const saved = await redoSlide(deps, getProject(db, project.id)!, n, extracted.pieceOnly.trim() || comment);
        return { slides: saved, outputs: getOutputs(db, project.id), savedRules, derivedStale: getProject(db, project.id)!.derivedStale };
      });
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
  });

  app.post<{ Params: { id: string }; Body: { presets?: unknown } | undefined }>("/api/studio/projects/:id/rerender", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review", "done"], "Only finished slides can be re-rendered.");
    if (!project) return;
    const presets = req.body?.presets;
    if (presets !== undefined) {
      if (!Array.isArray(presets) || !presets.length) return reply.code(400).send({ error: "Pick at least one preset." });
      const bad = presets.find((p) => typeof p !== "string" || !(p in PRESETS));
      if (bad !== undefined) return reply.code(400).send({ error: `Unknown preset "${String(bad)}".` });
      const next = [...new Set(presets as PresetId[])];
      try {
        checkFormats(project.formats, next);
      } catch (err) {
        if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
        throw err;
      }
      setPresets(db, project.id, next);
    }
    start(deps, project.id, "render", { rerender: true });
    return getProject(db, project.id);
  });

  // Check-in after the carousel: go on to the infographic and diagrams, with an optional comment to steer them.
  app.post<{ Params: { id: string }; Body: { comment?: unknown } | undefined }>("/api/studio/projects/:id/continue", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["carousel"], "The project isn't waiting after its carousel.");
    if (!project) return;
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    let savedRules: Rule[] = [];
    try {
      const note = await exclusive(project.id, async () => {
        if (!comment) return null;
        addCheckin(db, project.id, 4, comment);
        const extracted = await extractRules(trackedProvider(deps, project.id), comment, listRules(db), `After the carousel of "${project.title}", before its infographic and diagrams are made.`);
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 4 });
        // A comment that's only a standing rule still steers this project's infographic and diagrams.
        const note = extracted.pieceOnly.trim() || comment;
        setDiagramNote(db, project.id, note);
        setNotePending(db, project.id, true);
        return note;
      });
      // The diagrams were planned before the carousel: the comment revises them and the infographic, then they're made.
      start(deps, project.id, "produce", { note: note ?? undefined });
      return { ...getProject(db, project.id)!, busy: true, savedRules };
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
  });

  // Make (or update, after the slides changed) the infographic and diagrams from the current script.
  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/derive", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review", "done"], "The infographic and diagrams can only be made from finished slides.");
    if (!project) return;
    const formats = project.formats.infographic || project.formats.diagram ? project.formats : { ...project.formats, infographic: true, diagram: true };
    try {
      checkFormats(formats, project.presets);
    } catch (err) {
      if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
    if (formats !== project.formats) setFormats(db, project.id, formats);
    start(deps, project.id, "derive");
    return { ...getProject(db, project.id)!, busy: true };
  });

  // Check-in 3: rewrite the infographic from Yujian's comment and render it again.
  app.post<{ Params: { id: string }; Body: { comment?: unknown } }>("/api/studio/projects/:id/infographic/redo", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "The infographic can only be redone at check-in 3.");
    if (!project) return;
    const info = getInfographic(db, project.id);
    if (!info) return reply.code(404).send({ error: "This project has no infographic yet." });
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (!comment) return reply.code(400).send({ error: "Say what to change on the infographic." });
    addCheckin(db, project.id, 3, comment);
    let savedRules: Rule[] = [];
    try {
      return await exclusive(project.id, async () => {
        const provider = trackedProvider(deps, project.id);
        const extracted = await extractRules(provider, comment, listRules(db), `Check-in 3 for "${project.title}": the one-page infographic titled "${info.title}".`);
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 3 });
        saveInfographic(db, project.id, await reviseInfographic(provider, scriptCtx(db, project), getSlides(db, project.id), info, extracted.pieceOnly.trim() || comment));
        const made = await makeInfographic(deps, getProject(db, project.id)!, "fit");
        setProgress(db, project.id, null);
        return { infographic: made, outputs: getOutputs(db, project.id), savedRules };
      });
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
  });

  // Keep anyway, for a flagged claim on an infographic point (or its stat).
  app.post<{ Params: { id: string }; Body: { point?: unknown; claim?: unknown } }>("/api/studio/projects/:id/infographic/keep", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Claims can only be kept at check-in 3.");
    if (!project) return;
    const info = getInfographic(db, project.id);
    const { point, claim } = req.body ?? {};
    const holder = !info ? undefined : point === "stat" ? info.stat : typeof point === "number" ? info.points[point] : undefined;
    const c = typeof claim === "number" ? holder?.claims[claim] : undefined;
    if (!info || !holder || !c) return reply.code(404).send({ error: "Not found" });
    holder.claims[claim as number] = { ...c, status: "kept", keptAt: now() };
    saveInfographic(db, project.id, info);
    return { infographic: info };
  });

  // Check-in 3: rewrite one diagram from Yujian's comment, then make the video again in the background.
  app.post<{ Params: { id: string; n: string }; Body: { comment?: unknown } }>("/api/studio/projects/:id/diagrams/:n/redo", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Diagrams can only be redone at check-in 3.");
    if (!project) return;
    const n = Number(req.params.n);
    const diagrams = getDiagrams(db, project.id);
    const d = diagrams.find((x) => x.n === n);
    if (!d) return reply.code(404).send({ error: "Not found" });
    const comment = typeof req.body?.comment === "string" ? req.body.comment.trim() : "";
    if (!comment) return reply.code(400).send({ error: "Say what to change on this diagram." });
    addCheckin(db, project.id, 3, comment);
    let savedRules: Rule[] = [];
    try {
      await exclusive(project.id, async () => {
        const provider = trackedProvider(deps, project.id);
        const extracted = await extractRules(provider, comment, listRules(db), `Check-in 3 for "${project.title}": diagram ${n}, "${d.title}".`);
        savedRules = applyExtracted(db, extracted, { projectId: project.id, checkin: 3 });
        const vision = getModel(db, project.modelId)?.caps.vision !== false;
        const next = await reviseDiagram(provider, scriptCtx(db, project), d, getImages(db, project.sourceIds), [extracted.pieceOnly.trim() || comment], vision);
        saveDiagrams(db, project.id, diagrams.map((x) => (x.n === n ? next : x)));
      });
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
    // Measuring and rendering take a while; check-in 3 follows the progress.
    void exclusive(project.id, async () => {
      try {
        const fresh = getProject(db, project.id)!;
        const stills = await checkDiagrams(deps, fresh, "fit");
        await narrate(deps, fresh, [n]);
        // Its post (and, for the strongest diagram, the carousel's build-up and PDFs), then its videos.
        if (fresh.formats.carousel) await makeDecks(deps, fresh, [n]);
        await makeDiagramVideo(deps, fresh, stills, [n]);
      } catch (err) {
        setProgress(db, project.id, `Video failed: ${(err as Error).message || String(err)}`);
      }
    }).catch(() => {});
    return { diagrams: getDiagrams(db, project.id), savedRules, busy: true };
  });

  // Keep anyway, for a diagram's flagged answer.
  app.post<{ Params: { id: string; n: string } }>("/api/studio/projects/:id/diagrams/:n/answer/keep", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Claims can only be kept at check-in 3.");
    if (!project) return;
    const diagrams = getDiagrams(db, project.id);
    const d = diagrams.find((x) => x.n === Number(req.params.n));
    if (!d) return reply.code(404).send({ error: "Not found" });
    d.answerClaim = { ...d.answerClaim, status: "kept", keptAt: now() };
    saveDiagrams(db, project.id, diagrams);
    return { diagrams };
  });

  // Keep anyway, for a flagged step caption.
  app.post<{ Params: { id: string; n: string; i: string } }>("/api/studio/projects/:id/diagrams/:n/steps/:i/keep", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Claims can only be kept at check-in 3.");
    if (!project) return;
    const diagrams = getDiagrams(db, project.id);
    const d = diagrams.find((x) => x.n === Number(req.params.n));
    const step = d?.steps[Number(req.params.i)];
    if (!d || !step) return reply.code(404).send({ error: "Not found" });
    step.claim = { ...step.claim, status: "kept", keptAt: now() };
    saveDiagrams(db, project.id, diagrams);
    return { diagrams };
  });

  // The main carousel at one size, in order, with the strongest diagram's build-up in its place.
  app.get<{ Params: { id: string; preset: string } }>("/api/studio/projects/:id/carousel/:preset", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project || !(req.params.preset in PRESETS)) return reply.code(404).send({ error: "Not found" });
    return mainSequence(db, project.id, req.params.preset as PresetId).map((e) =>
      e.kind === "slide" ? { kind: "slide", n: e.n, outputId: e.output.id, createdAt: e.output.createdAt } : { kind: "diagram", diagram: e.diagram, step: e.step, outputId: e.output.id, createdAt: e.output.createdAt },
    );
  });

  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/branch", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    try {
      const branch = createProject(db, { title: `${project.title} (branch)`, sourceIds: project.sourceIds, modelId: project.modelId, presets: project.presets, formats: project.formats, pauseAfterCarousel: project.pauseAfterCarousel });
      start(deps, branch.id, "angles");
      return branch;
    } catch (err) {
      if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  app.post<{ Params: { id: string } }>("/api/studio/projects/:id/finish", async (req, reply) => {
    const project = idle(Number(req.params.id), reply, ["review"], "Only a project at check-in 3 can be finished.");
    if (!project) return;
    setState(db, project.id, "done");
    return getProject(db, project.id);
  });

  app.get<{ Params: { id: string; outputId: string } }>("/api/studio/projects/:id/outputs/:outputId", async (req, reply) => {
    const out = getOutputFiles(db, Number(req.params.id)).find((o) => o.id === Number(req.params.outputId));
    if (!out || !existsSync(out.path)) return reply.code(404).send({ error: "Not found" });
    // Byte ranges, so video players (Safari's in particular) can play and seek the MP4.
    const size = statSync(out.path).size;
    reply.type(MIME[out.kind]).header("accept-ranges", "bytes");
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (!range || (!range[1] && !range[2])) return reply.header("content-length", size).send(createReadStream(out.path));
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size || start > end) return reply.code(416).header("content-range", `bytes */${size}`).send();
    return reply
      .code(206)
      .header("content-range", `bytes ${start}-${end}/${size}`)
      .header("content-length", end - start + 1)
      .send(createReadStream(out.path, { start, end }));
  });

  // Deletes the project, its records and its rendered files. Drafts made from it keep their own copies of the media.
  app.delete<{ Params: { id: string } }>("/api/studio/projects/:id", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    if (isBusy(project.id)) return reply.code(409).send({ error: "This project is working on a step. Delete it when that's done." });
    db.prepare("delete from studio_projects where id = ? and user_id = 'local'").run(project.id);
    rmSync(projectDir(deps, project.id), { recursive: true, force: true });
    return reply.code(204).send();
  });

  // Publish: the picked files become an unapproved draft, opened in the draft editor to pick accounts, times and approve.
  app.post<{ Params: { id: string }; Body: { outputIds?: unknown } | undefined }>("/api/studio/projects/:id/draft", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    const ids = req.body?.outputIds;
    if (!Array.isArray(ids) || !ids.every((i) => Number.isInteger(i))) return reply.code(400).send({ error: "outputIds must be a list of file ids." });
    try {
      return draftFromOutputs(db, deps.config.mediaDir, project, ids as number[]);
    } catch (err) {
      if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  // Publish → New draft → Choose from Studio: every project's postable pieces, tagged with size and the sites they were made for.
  app.get("/api/studio/pieces", async () =>
    listProjects(db)
      .map((p) => {
        const text = { slides: getSlides(db, p.id), infographic: getInfographic(db, p.id), diagrams: getDiagrams(db, p.id) };
        return { projectId: p.id, title: p.title, updatedAt: p.updatedAt, pieces: listPieces(db, p).map((piece) => ({ ...piece, suggested: scriptCaption(p, piece, text) })) };
      })
      .filter((p) => p.pieces.length),
  );

  // A caption for one piece, written by the project's model from the piece's own text and the angle.
  app.post<{ Params: { id: string }; Body: { key?: unknown; mode?: unknown; caption?: unknown; xCaption?: unknown } | undefined }>("/api/studio/projects/:id/caption", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    const piece = listPieces(db, project).find((p) => p.key === req.body?.key);
    if (!piece) return reply.code(400).send({ error: "That piece isn't part of this project any more. Reload the list." });
    const content = pieceContent(piece, { slides: getSlides(db, project.id), infographic: getInfographic(db, project.id), diagrams: getDiagrams(db, project.id) });
    if (req.body?.mode !== undefined && req.body.mode !== "hashtags") return reply.code(400).send({ error: "Unknown caption mode." });
    if (req.body?.mode === "hashtags" && [req.body.caption, req.body.xCaption].some((v) => typeof v !== "string" || v.length > 10_000)) {
      return reply.code(400).send({ error: "Supply caption and xCaption text to suggest hashtags." });
    }
    try {
      if (req.body?.mode === "hashtags") return await suggestHashtags(trackedProvider(deps, project.id), project, content, { caption: req.body.caption as string, xCaption: req.body.xCaption as string }, listRules(db));
      return await writeCaption(trackedProvider(deps, project.id), project, piece, content, listRules(db));
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message });
    }
  });

  // Several picked pieces at once: one unapproved draft each, all or none.
  app.post<{ Body: { items?: unknown } | undefined }>("/api/studio/drafts", async (req, reply) => {
    const items = req.body?.items;
    const ok =
      Array.isArray(items) &&
      items.length > 0 &&
      items.length <= 50 &&
      items.every(
        (i) =>
          i && Number.isInteger(i.projectId) && Array.isArray(i.outputIds) && i.outputIds.every((o: unknown) => Number.isInteger(o)) &&
          (i.caption === undefined || (typeof i.caption === "string" && i.caption.length <= 10_000)) &&
          (i.xCaption === undefined || (typeof i.xCaption === "string" && i.xCaption.length <= 10_000)),
      );
    if (!ok) return reply.code(400).send({ error: "items must be a list of { projectId, outputIds, caption?, xCaption? }." });
    try {
      return db.transaction(() =>
        (items as { projectId: number; outputIds: number[]; caption?: string; xCaption?: string }[]).map((i) => {
          const project = getProject(db, i.projectId);
          if (!project) throw new ProjectInputError(`Studio project ${i.projectId} no longer exists.`);
          return draftFromOutputs(db, deps.config.mediaDir, project, i.outputIds, { caption: i.caption, xCaption: i.xCaption });
        }),
      )();
    } catch (err) {
      if (err instanceof ProjectInputError) return reply.code(400).send({ error: err.message });
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>("/api/studio/projects/:id/download", async (req, reply) => {
    const project = getProject(db, Number(req.params.id));
    if (!project) return reply.code(404).send({ error: "Not found" });
    const outs = getOutputFiles(db, project.id).filter((o) => o.kind !== "preview" && existsSync(o.path));
    if (!outs.length) return reply.code(404).send({ error: "Nothing has been rendered yet." });
    // PNGs, MP4s and GIFs are already compressed; storing them keeps the zip fast.
    // Slides go in a folder per size; every other file keeps its name (carousel-4x5.pdf, carousel-4x5-infographic.png, …).
    const two = (i: number) => String(i).padStart(2, "0");
    const entries: [string, string][] = [];
    // The main carousel's slides numbered in posting order, with the build-up in its place.
    for (const preset of new Set(outs.filter((o) => o.kind === "png" && o.format === "carousel").map((o) => o.preset))) {
      mainSequence(db, project.id, preset).forEach((e, i) => entries.push([`${preset}/${two(i + 1)}.png`, e.output.path]));
    }
    for (const o of outs) {
      if (o.kind === "png" || o.kind === "diagram-still") continue;
      if (o.diagramN != null) {
        // Each diagram's post in its own folder: slides, PDF, videos.
        const name = o.kind === "diagram-slide" ? `${o.preset}/${two(o.slideN ?? 0)}.png` : `${o.preset}.${o.kind}`;
        entries.push([`diagram-${o.diagramN}/${name}`, o.path]);
      } else entries.push([basename(o.path), o.path]);
    }
    const files: Zippable = Object.fromEntries(entries.map(([name, path]) => [name, [new Uint8Array(readFileSync(path)), { level: 0 }]]));
    return reply
      .type("application/zip")
      .header("content-disposition", `attachment; filename="${slug(project.title)}.zip"`)
      .send(Buffer.from(zipSync(files)));
  });
}
