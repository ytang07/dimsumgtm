import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { createRunManager } from "../../server/runs/manager";
import { tempDb } from "../helpers/db";

async function setup() {
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const db = tempDb();
  const runs = createRunManager(db);
  const app = await buildApp({ config, db, runs, secrets: { get: () => undefined } });
  return { app, db, runs, config };
}

describe("runs routes", () => {
  it("lists runs and shows a run with steps", async () => {
    const { app, runs } = await setup();
    const id = runs.start("collect", { a: 1 }, null, async (ctx) => {
      const w = ctx.worker("X");
      w.step({ kind: "log", payload: "one" });
      w.end("done");
    });
    await runs.waitFor(id);
    expect((await app.inject("/api/runs")).json()[0]).toMatchObject({ id, job: "collect", status: "done" });
    const detail = (await app.inject(`/api/runs/${id}`)).json();
    expect(detail.workers[0].steps[0]).toMatchObject({ kind: "log", payload: "one" });
  });

  it("SSE replays persisted steps for a finished run, then ends", async () => {
    const { app, runs } = await setup();
    const id = runs.start("collect", {}, null, async (ctx) => {
      const w = ctx.worker("X");
      w.step({ kind: "log", payload: "first" });
      w.end("done");
    });
    await runs.waitFor(id);
    const res = await app.inject(`/api/runs/${id}/events`);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.body.indexOf('"first"')).toBeGreaterThan(-1);
    expect(res.body).toContain("event: end");
  });

  it("serves artifacts but refuses paths outside the folder", async () => {
    const { app, config } = await setup();
    writeFileSync(join(config.artifactsDir, "a.png"), "png");
    expect((await app.inject("/api/artifacts/a.png")).statusCode).toBe(200);
    expect((await app.inject("/api/artifacts/..%2Fdata.db")).statusCode).toBe(400);
  });
});
