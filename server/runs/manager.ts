import type { Db } from "../db/client";
import { json, parseJson } from "../db/client";
import type { StepEvent } from "../engine/loop";
import { addUsage, ZERO_USAGE, type Usage } from "../providers/types";
import { costOf, getModel } from "../providers/registry";
import { EventBus, type RunEvent, type StepRow } from "./events";

export type WorkerStatus = "running" | "done" | "failed" | "signed_out" | "stopped";

export interface WorkerHandle {
  id: number;
  step(e: StepEvent): void;
  end(status: Exclude<WorkerStatus, "running">, error?: string, usage?: Usage): void;
}

export interface RunCtx {
  runId: number;
  signal: AbortSignal;
  worker(label: string, accountId?: number): WorkerHandle;
  addUsage(u: Usage): void;
}

export interface RunManager {
  start(job: "collect" | "report", params: unknown, modelId: number | null, work: (ctx: RunCtx) => Promise<void>): number;
  stop(runId: number): boolean;
  subscribe(runId: number, fn: (e: RunEvent) => void): () => void;
  recoverInterrupted(): number;
  waitFor(runId: number): Promise<void>;
  isActive(runId: number): boolean;
}

export function createRunManager(db: Db): RunManager {
  const bus = new EventBus();
  const active = new Map<number, { ctrl: AbortController; done: Promise<void> }>();

  const insertStep = db.prepare(
    "insert into run_steps (worker_id, n, kind, payload, screenshot_path, at) values (?, ?, ?, ?, ?, ?)",
  );

  function start(job: "collect" | "report", params: unknown, modelId: number | null, work: (ctx: RunCtx) => Promise<void>) {
    const runId = Number(
      db
        .prepare("insert into runs (job, model_id, status, started_at, params) values (?, ?, 'running', ?, ?)")
        .run(job, modelId, Date.now(), json(params)).lastInsertRowid,
    );
    const ctrl = new AbortController();
    const workers: { id: number; status: WorkerStatus }[] = [];
    let usage: Usage = ZERO_USAGE;

    const ctx: RunCtx = {
      runId,
      signal: ctrl.signal,
      addUsage: (u) => (usage = addUsage(usage, u)),
      worker(label, accountId) {
        const id = Number(
          db.prepare("insert into run_workers (run_id, account_id, label, status) values (?, ?, ?, 'running')").run(runId, accountId ?? null, label)
            .lastInsertRowid,
        );
        const w = { id, status: "running" as WorkerStatus };
        workers.push(w);
        let n = 0;
        bus.publish(runId, { type: "worker", workerId: id, label, status: "running" });
        return {
          id,
          step(e) {
            const at = Date.now();
            const row = insertStep.run(id, ++n, e.kind, JSON.stringify(e.payload ?? null), e.screenshotPath ?? null, at);
            const step: StepRow = { id: Number(row.lastInsertRowid), workerId: id, n, kind: e.kind, payload: e.payload, screenshotPath: e.screenshotPath ?? null, at };
            bus.publish(runId, { type: "step", workerId: id, step });
          },
          end(status, error, u) {
            if (w.status !== "running") return;
            w.status = status;
            if (u) usage = addUsage(usage, u);
            db.prepare("update run_workers set status = ?, error = ?, usage = ?, finished_at = ? where id = ?").run(status, error ?? null, json(u), Date.now(), id);
            bus.publish(runId, { type: "worker", workerId: id, label, status, error });
          },
        };
      },
    };

    const done = (async () => {
      let status: string;
      let error: string | undefined;
      try {
        await work(ctx);
        if (ctrl.signal.aborted) status = "stopped";
        else if (!workers.length || workers.some((w) => w.status === "done")) status = "done";
        else status = "failed";
      } catch (err) {
        status = ctrl.signal.aborted ? "stopped" : "failed";
        error = (err as Error).message;
      }
      for (const w of workers.filter((x) => x.status === "running")) {
        w.status = ctrl.signal.aborted ? "stopped" : "failed";
        db.prepare("update run_workers set status = ?, finished_at = ? where id = ?").run(w.status, Date.now(), w.id);
      }
      const model = modelId != null ? getModel(db, modelId) : undefined;
      db.prepare("update runs set status = ?, finished_at = ?, usage = ?, error = ? where id = ?").run(
        status,
        Date.now(),
        JSON.stringify({ ...usage, cost: costOf(model, usage) }),
        error ?? null,
        runId,
      );
      active.delete(runId);
      bus.publish(runId, { type: "run", status, error });
    })();
    active.set(runId, { ctrl, done });
    return runId;
  }

  return {
    start,
    stop(runId) {
      const a = active.get(runId);
      if (!a) return false;
      a.ctrl.abort();
      return true;
    },
    subscribe: (runId, fn) => bus.subscribe(runId, fn),
    recoverInterrupted() {
      const now = Date.now();
      db.prepare("update run_workers set status = 'stopped', finished_at = ? where status = 'running'").run(now);
      return db.prepare("update runs set status = 'interrupted', finished_at = ? where status in ('running', 'queued')").run(now).changes;
    },
    waitFor: async (runId) => active.get(runId)?.done,
    isActive: (runId) => active.has(runId),
  };
}

export function readSteps(db: Db, workerId: number, limit = 200): StepRow[] {
  const rows = db
    .prepare("select * from (select * from run_steps where worker_id = ? order by n desc limit ?) order by n")
    .all(workerId, limit) as any[];
  return rows.map((r) => ({
    id: r.id,
    workerId: r.worker_id,
    n: r.n,
    kind: r.kind,
    payload: parseJson(r.payload, null),
    screenshotPath: r.screenshot_path,
    at: r.at,
  }));
}
