import type { FastifyInstance } from "fastify";
import type { StudioDeps } from "../library/add";
import { applyExtracted, extractRules } from "../style/rules";
import { listRules, type Rule } from "../style/store";
import type { PresetId, Project } from "../types";
import { addCheckin, createProject, getOutputs, getProject, getSlides, listProjects, ProjectInputError, setChosenAngle } from "./projects";
import { isBusy, runStage, trackedProvider, type Stage, type StageOpts } from "./runner";

const BUSY = "This project is already working on a step.";

// Stages run in the background; their failures are stored on the project.
const start = (deps: StudioDeps, id: number, stage: Stage, opts?: StageOpts) => void runStage(deps, id, stage, opts).catch(() => {});

const anglesContext = (p: Project) =>
  `Check-in 1 (angles) for the carousel "${p.title}". Angles shown:\n${p.angles.map((a, i) => `${i + 1}. ${a.hook} (for ${a.audience}): ${a.argument}`).join("\n")}`;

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
}
