import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { createRunManager } from "../../server/runs/manager";
import { addAccount, tempDb } from "../helpers/db";
import { fakePool } from "../helpers/fake-runtime";

describe("collect route and overview", () => {
  it("refuses a second collect while one is running, and reports overview counts", async () => {
    const db = tempDb();
    addAccount(db, "x", "me");
    const runs = createRunManager(db);
    const app = await buildApp({ db, runs, secrets: { get: () => undefined }, browsers: fakePool(), home: "/ah", connectors: [], providerFor: () => ({ generate: async () => new Promise(() => {}) }) as any });
    expect((await app.inject({ method: "POST", url: "/api/collect", payload: {} })).statusCode).toBe(400);
    db.prepare("insert into runs (job, status, started_at) values ('collect', 'running', 1)").run();
    expect((await app.inject({ method: "POST", url: "/api/collect", payload: { modelId: 1 } })).statusCode).toBe(409);
    expect((await app.inject("/api/overview")).json()).toMatchObject({ accounts: 1, posts: 0, lastCollectedAt: null, runningCollect: expect.any(Number) });
  });
});
