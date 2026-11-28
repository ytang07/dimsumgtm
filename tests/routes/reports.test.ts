import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { createRunManager } from "../../server/runs/manager";
import { tempDb } from "../helpers/db";
import { call, scriptedProvider } from "../helpers/scripted-provider";

describe("report routes", () => {
  it("starts a report, lists it and downloads markdown; saves requests", async () => {
    const db = tempDb();
    const runs = createRunManager(db);
    const provider = scriptedProvider([[call("finish_report", { markdown: "# Hello" })]]);
    const app = await buildApp({ db, runs, secrets: { get: () => undefined }, providerFor: () => provider });
    const bad = await app.inject({ method: "POST", url: "/api/reports", payload: { request: "x", audience: "me" } });
    expect(bad.statusCode).toBe(400);
    const { runId } = (await app.inject({ method: "POST", url: "/api/reports", payload: { modelId: 1, request: "x", audience: "me" } })).json();
    await runs.waitFor(runId);
    const list = (await app.inject("/api/reports")).json();
    expect(list[0]).toMatchObject({ request: "x", audience: "me", runId });
    const md = await app.inject(`/api/reports/${list[0].id}/md`);
    expect(md.headers["content-disposition"]).toContain("attachment");
    expect(md.body).toContain("# Hello");
    await app.inject({ method: "POST", url: "/api/saved-requests", payload: { name: "Monthly sponsor", request: "x", audience: "partner" } });
    expect((await app.inject("/api/saved-requests")).json()[0]).toMatchObject({ name: "Monthly sponsor", audience: "partner" });
  });
});
