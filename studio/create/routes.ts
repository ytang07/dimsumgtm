import { createReadStream, existsSync } from "node:fs";
import type { FastifyInstance, FastifyReply } from "fastify";
import { now } from "../../server/db/client";
import type { StudioDeps } from "../library/add";
import { applyExtracted, extractRules } from "../style/rules";
import { listRules, type Rule } from "../style/store";
import type { PresetId, Project, Slide } from "../types";
import { addCheckin, createProject, getOutputs, getProject, getSlides, listProjects, ProjectInputError, saveSlides, setChosenAngle } from "./projects";
import { BusyError, exclusive, isBusy, runStage, schedulePreviews, scriptCtx, trackedProvider, type Stage, type StageOpts } from "./runner";
import { carryKept, reviseSlides, SlidesInput, toSlides, withCredits } from "./script";
import { zodProblem } from "./tool";
import { checkSlides, headingOf } from "./trace";

const BUSY = "This project is already working on a step.";

// Stages run in the background; their failures are stored on the project.
const start = (deps: StudioDeps, id: number, stage: Stage, opts?: StageOpts) => void runStage(deps, id, stage, opts).catch(() => {});

const anglesContext = (p: Project) =>
  `Check-in 1 (angles) for the carousel "${p.title}". Angles shown:\n${p.angles.map((a, i) => `${i + 1}. ${a.hook} (for ${a.audience}): ${a.argument}`).join("\n")}`;

const scriptContext = (p: Project, slides: Slide[]) =>
  `Check-in 2 (script) for the carousel "${p.title}". Slides shown:\n${slides.map((s) => `${s.n}. ${s.layout}: ${headingOf(s)}`).join("\n")}`;

const plural = (k: number) => `${k} claim${k === 1 ? " is" : "s are"}`;

export async function projectRoutes(app: FastifyInstance, deps: StudioDeps) {
  const { db } = deps;

  app.post<{ Body: { title?: string; sourceIds?: unknown; modelId?: unknown; presets?: unknown } }>("/api/studio/projects", async (req, reply) => {
    const b = req.body ?? {};
    const sourceIds = Array.isArray(b.sourceIds) ? b.sourceIds.map(Number).filter(Number.isFinite) : [];
    const modelId = Number(b.modelId);
    if (!Number.isFinite(modelId)) return reply.code(400).send({ error: "Pick a model." });
    if (b.presets !== undefined && !Array.isArray(b.presets)) return reply.code(400).send({ error: "presets must be a list" });
    try {
      const project = createProject(db, { title: typeof b.title === "string" ? b.title : undefined, sourceIds, modelId, presets: b.presets as PresetId[] | undefined });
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
    return { ...project, slides: getSlides(db, project.id), outputs: getOutputs(db, project.id) };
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
        }
        return { slides: getSlides(db, project.id), savedRules };
      });
    } catch (err) {
      if (err instanceof BusyError) return reply.code(409).send({ error: BUSY });
      return reply.code(502).send({ error: (err as Error).message, savedRules });
    }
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
}
