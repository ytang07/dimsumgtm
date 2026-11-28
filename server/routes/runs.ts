import { createReadStream, existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import type { FastifyInstance } from "fastify";
import type { Config } from "../config";
import type { Db } from "../db/client";
import { parseJson } from "../db/client";
import type { RunEvent } from "../runs/events";
import { readSteps, type RunManager } from "../runs/manager";
import type { StepRow } from "../runs/events";

export function runRow(r: any) {
  return {
    id: r.id,
    job: r.job,
    modelId: r.model_id,
    status: r.status,
    startedAt: r.started_at,
    finishedAt: r.finished_at,
    usage: parseJson(r.usage, null),
    params: parseJson(r.params, null),
    error: r.error,
  };
}

const workerRow = (w: any) => ({ id: w.id, label: w.label, accountId: w.account_id, status: w.status, error: w.error, finishedAt: w.finished_at });

export async function runRoutes(app: FastifyInstance, { db, runs, config }: { db: Db; runs: RunManager; config?: Config }) {
  // Screenshots are stored with absolute paths; the UI gets a URL under /api/artifacts instead.
  const artifactUrl = (p: string | null) => {
    if (!p || !config) return null;
    const rel = relative(config.artifactsDir, p);
    return rel.startsWith("..") ? null : `/api/artifacts/${rel.split("/").map(encodeURIComponent).join("/")}`;
  };
  const withUrl = (step: StepRow) => ({ ...step, screenshotPath: undefined, screenshotUrl: artifactUrl(step.screenshotPath) });
  app.get("/api/runs", async () => {
    const rows = db.prepare("select * from runs where user_id = 'local' order by id desc limit 50").all() as any[];
    const workers = db.prepare("select run_id, status from run_workers where run_id = ?");
    return rows.map((r) => ({ ...runRow(r), workers: (workers.all(r.id) as any[]).map((w) => w.status) }));
  });

  app.get<{ Params: { id: string } }>("/api/runs/:id", async (req, reply) => {
    const run = db.prepare("select * from runs where id = ? and user_id = 'local'").get(Number(req.params.id));
    if (!run) return reply.code(404).send({ error: "Run not found" });
    const workers = db.prepare("select * from run_workers where run_id = ? order by id").all(Number(req.params.id)) as any[];
    const report = db.prepare("select id from reports where run_id = ?").get(Number(req.params.id)) as { id: number } | undefined;
    return { ...runRow(run), reportId: report?.id ?? null, workers: workers.map((w) => ({ ...workerRow(w), steps: readSteps(db, w.id).map(withUrl) })) };
  });

  app.get<{ Params: { id: string } }>("/api/runs/:id/events", async (req, reply) => {
    const runId = Number(req.params.id);
    const run = db.prepare("select status from runs where id = ?").get(runId) as { status: string } | undefined;
    if (!run) return reply.code(404).send({ error: "Run not found" });
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    // Subscribe first so nothing is missed between replay and live; drop live steps already replayed.
    const buffered: RunEvent[] = [];
    let replaying = true;
    const seen = new Set<number>();
    const finish = () => {
      send("end", {});
      res.end();
    };
    const unsubscribe = runs.subscribe(runId, (e) => {
      if (replaying) return void buffered.push(e);
      deliver(e);
    });
    const deliver = (e: RunEvent) => {
      if (e.type === "step") {
        if (seen.has(e.step.id)) return;
        seen.add(e.step.id);
      }
      send(e.type, e.type === "step" ? { ...e, step: withUrl(e.step) } : e);
      if (e.type === "run") {
        unsubscribe();
        finish();
      }
    };
    const workers = db.prepare("select * from run_workers where run_id = ? order by id").all(runId) as any[];
    for (const w of workers) {
      send("worker", { type: "worker", workerId: w.id, label: w.label, status: w.status, error: w.error });
      for (const step of readSteps(db, w.id, 1000)) {
        seen.add(step.id);
        send("step", { type: "step", workerId: w.id, step: withUrl(step) });
      }
    }
    replaying = false;
    for (const e of buffered) deliver(e);
    if (!runs.isActive(runId)) {
      unsubscribe();
      const final = db.prepare("select status, error from runs where id = ?").get(runId) as any;
      send("run", { type: "run", status: final.status, error: final.error });
      finish();
      return;
    }
    req.raw.on("close", unsubscribe);
  });

  app.post<{ Params: { id: string } }>("/api/runs/:id/stop", async (req) => ({ stopped: runs.stop(Number(req.params.id)) }));

  if (config) {
    app.get<{ Params: { "*": string } }>("/api/artifacts/*", async (req, reply) => {
      const wanted = decodeURIComponent(req.params["*"] ?? "");
      const full = resolve(config.artifactsDir, wanted);
      const rel = relative(config.artifactsDir, full);
      if (!wanted || wanted.includes("..") || rel.startsWith("..") || rel === "") return reply.code(400).send({ error: "Bad path" });
      if (!existsSync(full)) return reply.code(404).send({ error: "Not found" });
      return reply.type(full.endsWith(".png") ? "image/png" : "application/octet-stream").send(createReadStream(full));
    });
  }
}
