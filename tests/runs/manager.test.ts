import { describe, expect, it } from "vitest";
import { createRunManager } from "../../server/runs/manager";
import { addAccount, tempDb } from "../helpers/db";

describe("run manager", () => {
  it("run is done when any worker is done; worker statuses persist", async () => {
    const db = tempDb();
    const a = addAccount(db, "x", "a");
    const b = addAccount(db, "tiktok", "b");
    const runs = createRunManager(db);
    const id = runs.start("collect", {}, null, async (ctx) => {
      const w1 = ctx.worker("X", a);
      w1.step({ kind: "log", payload: { hi: 1 } });
      w1.end("signed_out", "signed out: login page");
      const w2 = ctx.worker("TikTok", b);
      w2.end("done", undefined, { inputTokens: 100, outputTokens: 10 });
    });
    await runs.waitFor(id);
    const run = db.prepare("select * from runs where id = ?").get(id) as any;
    expect(run.status).toBe("done");
    expect(JSON.parse(run.usage)).toMatchObject({ inputTokens: 100, outputTokens: 10 });
    const workers = db.prepare("select label, status from run_workers where run_id = ? order by id").all(id);
    expect(workers).toEqual([{ label: "X", status: "signed_out" }, { label: "TikTok", status: "done" }]);
  });

  it("all workers failing fails the run", async () => {
    const db = tempDb();
    const runs = createRunManager(db);
    const id = runs.start("collect", {}, null, async (ctx) => ctx.worker("X").end("failed", "boom"));
    await runs.waitFor(id);
    expect((db.prepare("select status from runs where id = ?").get(id) as any).status).toBe("failed");
  });

  it("stop aborts, marks stopped and keeps earlier steps", async () => {
    const db = tempDb();
    const runs = createRunManager(db);
    let release!: () => void;
    const id = runs.start("collect", {}, null, async (ctx) => {
      const w = ctx.worker("X");
      w.step({ kind: "log", payload: "before" });
      await new Promise<void>((r) => {
        release = r;
        ctx.signal.addEventListener("abort", () => r());
      });
      w.end("stopped");
    });
    await new Promise((r) => setTimeout(r, 10));
    runs.stop(id);
    await runs.waitFor(id);
    expect((db.prepare("select status from runs where id = ?").get(id) as any).status).toBe("stopped");
    expect((db.prepare("select count(*) n from run_steps").get() as any).n).toBe(1);
    release?.();
  });

  it("recovers runs left running as interrupted", () => {
    const db = tempDb();
    db.prepare("insert into runs (job, status, started_at) values ('collect', 'running', 1)").run();
    const runs = createRunManager(db);
    expect(runs.recoverInterrupted()).toBe(1);
    expect((db.prepare("select status from runs").get() as any).status).toBe("interrupted");
  });

  it("a throwing job fails the run with its error", async () => {
    const db = tempDb();
    const runs = createRunManager(db);
    const id = runs.start("report", {}, null, async () => {
      throw new Error("no model");
    });
    await runs.waitFor(id);
    expect(db.prepare("select status, error from runs where id = ?").get(id)).toEqual({ status: "failed", error: "no model" });
  });

  it("subscribers get live steps", async () => {
    const db = tempDb();
    const runs = createRunManager(db);
    const seen: string[] = [];
    let go!: () => void;
    const gate = new Promise<void>((r) => (go = r));
    const id = runs.start("collect", {}, null, async (ctx) => {
      await gate;
      ctx.worker("X").step({ kind: "log", payload: "live" });
    });
    runs.subscribe(id, (e) => seen.push(e.type));
    go();
    await runs.waitFor(id);
    expect(seen).toContain("step");
    expect(seen.at(-1)).toBe("run");
  });
});
