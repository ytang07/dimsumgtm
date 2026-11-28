import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { startCollect, type CollectDeps } from "../jobs/collect";

export function runningCollect(db: CollectDeps["db"]): number | null {
  const r = db.prepare("select id from runs where job = 'collect' and status = 'running' order by id desc limit 1").get() as { id: number } | undefined;
  return r?.id ?? null;
}

export async function jobRoutes(app: FastifyInstance, deps: CollectDeps) {
  const { db } = deps;
  app.post("/api/collect", async (req, reply) => {
    const p = z.object({ modelId: z.number().int(), query: z.string().max(200).optional() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Pick a model to drive the agent" });
    const running = runningCollect(db);
    if (running) return reply.code(409).send({ error: "A collection is already running", runId: running });
    return { runId: startCollect(deps, p.data) };
  });

  app.get("/api/overview", async () => {
    const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    const last = db.prepare("select max(captured_at) t from post_metric_snapshots").get() as { t: number | null };
    return {
      accounts: count("select count(*) n from accounts where included = 1"),
      posts: count("select count(*) n from posts"),
      reports: count("select count(*) n from reports"),
      suggestedTopics: count("select count(*) n from topics where status = 'suggested'"),
      untagged: count("select count(*) n from posts p where not exists (select 1 from post_topics pt where pt.post_id = p.id)"),
      lastCollectedAt: last.t,
      runningCollect: runningCollect(db),
    };
  });
}
