import { relative } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import {
  approveDraft,
  cancelTarget,
  deleteDraft,
  createDraft,
  DraftInputError,
  DraftLockedError,
  DraftProblemsError,
  draftProblems,
  getDraft,
  getTarget,
  listDrafts,
  listQueue,
  markTarget,
  rescheduleTarget,
  updateDraft,
  type DraftView,
  type TargetView,
} from "../publish/drafts";

const DraftBody = z.object({
  caption: z.string().max(10_000),
  title: z.string().max(200).optional(),
  mediaIds: z.array(z.number().int()).max(20),
  siteCaptions: z.object({ instagram: z.string().max(10_000), linkedin: z.string().max(10_000), x: z.string().max(10_000) }).partial().optional(),
  targets: z.array(z.object({ accountId: z.number().int(), scheduledAt: z.number().int(), captionOverride: z.string().max(10_000).optional() })).max(20),
});

export interface DraftRouteDeps {
  db: Db;
  artifactsDir?: string;
  // Set by the scheduler (Task 5): schedule a target for now and run a tick.
  postNow?: (targetId: number) => Promise<void>;
}

export async function draftRoutes(app: FastifyInstance, { db, postNow, artifactsDir }: DraftRouteDeps) {
  // Screenshots are stored with absolute paths; the UI gets them under /api/artifacts.
  const shot = (p: string | null) => {
    if (!p || !artifactsDir) return null;
    const rel = relative(artifactsDir, p);
    return rel.startsWith("..") ? null : `/api/artifacts/${rel.split("/").map(encodeURIComponent).join("/")}`;
  };
  const viewT = (t: TargetView) => ({ ...t, screenshotBefore: shot(t.screenshotBefore), screenshotAfter: shot(t.screenshotAfter) });
  const viewD = (d: DraftView) => ({ ...d, targets: d.targets.map(viewT) });
  const withProblems = (id: number) => ({ ...viewD(getDraft(db, id)!), problems: draftProblems(db, id) });
  const fail = (reply: any, err: unknown) => {
    if (err instanceof DraftProblemsError) return reply.code(400).send({ error: err.message, problems: err.problems });
    if (err instanceof DraftLockedError) return reply.code(409).send({ error: err.message });
    if (err instanceof DraftInputError) return reply.code(400).send({ error: err.message });
    throw err;
  };
  const idOf = (req: any) => Number(req.params.id);

  app.get("/api/drafts", async () => listDrafts(db).map(viewD));
  app.get<{ Params: { id: string } }>("/api/drafts/:id", async (req, reply) =>
    getDraft(db, idOf(req)) ? withProblems(idOf(req)) : reply.code(404).send({ error: "Not found" }),
  );
  app.post("/api/drafts", async (req, reply) => {
    const p = DraftBody.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    try {
      return withProblems(createDraft(db, p.data).id);
    } catch (err) {
      return fail(reply, err);
    }
  });
  app.put<{ Params: { id: string } }>("/api/drafts/:id", async (req, reply) => {
    const p = DraftBody.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    try {
      return withProblems(updateDraft(db, idOf(req), p.data).id);
    } catch (err) {
      return fail(reply, err);
    }
  });
  app.post<{ Params: { id: string } }>("/api/drafts/:id/approve", async (req, reply) => {
    try {
      return viewD(approveDraft(db, idOf(req)));
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.delete<{ Params: { id: string } }>("/api/drafts/:id", async (req, reply) => {
    if (!getDraft(db, idOf(req))) return reply.code(404).send({ error: "Not found" });
    try {
      deleteDraft(db, idOf(req));
      return reply.code(204).send();
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.get("/api/queue", async () => listQueue(db).map(viewT));
  app.post<{ Params: { id: string } }>("/api/targets/:id/cancel", async (req, reply) => {
    try {
      cancelTarget(db, idOf(req));
      return getTarget(db, idOf(req));
    } catch (err) {
      return fail(reply, err);
    }
  });
  app.post<{ Params: { id: string } }>("/api/targets/:id/reschedule", async (req, reply) => {
    const p = z.object({ at: z.number().int() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Pick a time" });
    if (p.data.at < Date.now() - 60_000) return reply.code(400).send({ error: "Pick a time in the future" });
    try {
      rescheduleTarget(db, idOf(req), p.data.at);
      return getTarget(db, idOf(req));
    } catch (err) {
      return fail(reply, err);
    }
  });
  app.post<{ Params: { id: string } }>("/api/targets/:id/post-now", async (req, reply) => {
    if (!postNow) return reply.code(503).send({ error: "Posting isn't running" });
    try {
      await postNow(idOf(req));
      return getTarget(db, idOf(req));
    } catch (err) {
      return fail(reply, err);
    }
  });
  // An unsure post: the user checked the site and says whether it went out.
  app.post<{ Params: { id: string } }>("/api/targets/:id/resolve", async (req, reply) => {
    const p = z.object({ status: z.enum(["posted", "failed"]) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Say whether it was posted" });
    const t = getTarget(db, idOf(req));
    if (!t) return reply.code(404).send({ error: "Not found" });
    if (t.status !== "unsure") return reply.code(409).send({ error: "Only an unsure post can be resolved" });
    markTarget(db, t.id, p.data.status, { error: p.data.status === "failed" ? "Not posted (checked by you)" : null });
    return getTarget(db, t.id);
  });
}
