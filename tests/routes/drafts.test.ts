import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { addAccount, addLogin, tempDb } from "../helpers/db";
import { PNG } from "../helpers/media";

async function setup() {
  const db = tempDb();
  addLogin(db, "x");
  const x = addAccount(db, "x", "me");
  db.prepare("insert into connector_settings (connector_id, mode, status) values ('x', 'browser', 'signed_in')").run();
  const app = await buildApp({ db, config: loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) }) });
  const media = (await app.inject({ method: "POST", url: "/api/media", headers: { "content-type": "image/png" }, payload: PNG })).json();
  return { db, app, x, media };
}

describe("draft routes", () => {
  it("creates, approves and lists the queue", async () => {
    const { app, x, media } = await setup();
    const at = Date.now() + 3_600_000;
    const d = (await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "hi", mediaIds: [media.id], targets: [{ accountId: x, scheduledAt: at }] } })).json();
    expect(d).toMatchObject({ status: "draft", problems: [] });
    const ok = await app.inject({ method: "POST", url: `/api/drafts/${d.id}/approve` });
    expect(ok.json().status).toBe("approved");
    const q = (await app.inject("/api/queue")).json();
    expect(q).toEqual([expect.objectContaining({ platform: "x", status: "scheduled", scheduledAt: at })]);
    expect((await app.inject("/api/drafts")).json()).toHaveLength(1);
  });

  it("keeps per-site captions on the draft before any account is picked", async () => {
    const { app, media } = await setup();
    const d = (await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "long", siteCaptions: { x: "short" }, mediaIds: [media.id], targets: [] } })).json();
    expect(d.siteCaptions).toEqual({ x: "short" });
    const u = (await app.inject({ method: "PUT", url: `/api/drafts/${d.id}`, payload: { caption: "long", siteCaptions: { x: "shorter", linkedin: "pro" }, mediaIds: [media.id], targets: [] } })).json();
    expect(u.siteCaptions).toEqual({ x: "shorter", linkedin: "pro" });
    expect((await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "a", siteCaptions: { x: 1 }, mediaIds: [], targets: [] } })).statusCode).toBe(400);
  });

  it("refuses approval with the problems listed, and validates input", async () => {
    const { app, x, media } = await setup();
    const d = (await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "a".repeat(300), mediaIds: [media.id], targets: [{ accountId: x, scheduledAt: Date.now() + 60_000 }] } })).json();
    expect(d.problems[0].problems).toEqual(["X allows 280 characters; this is 300."]);
    const res = await app.inject({ method: "POST", url: `/api/drafts/${d.id}/approve` });
    expect(res.statusCode).toBe(400);
    expect(res.json().problems).toHaveLength(1);
    expect((await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: 1 } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "x", mediaIds: [999], targets: [] } })).statusCode).toBe(400);
  });

  it("cancels, reschedules and resolves an unsure post", async () => {
    const { db, app, x, media } = await setup();
    const at = Date.now() + 3_600_000;
    const d = (await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "hi", mediaIds: [media.id], targets: [{ accountId: x, scheduledAt: at }, { accountId: x, scheduledAt: at }] } })).json();
    await app.inject({ method: "POST", url: `/api/drafts/${d.id}/approve` });
    const [t1, t2] = d.targets.map((t: any) => t.id);
    expect((await app.inject({ method: "POST", url: `/api/targets/${t1}/reschedule`, payload: { at: at + 1 } })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: `/api/targets/${t2}/cancel` })).statusCode).toBe(200);
    db.prepare("update draft_targets set status = 'unsure' where id = ?").run(t1);
    expect((await app.inject({ method: "POST", url: `/api/targets/${t1}/resolve`, payload: { status: "posted" } })).statusCode).toBe(200);
    const q = (await app.inject("/api/queue")).json();
    expect(q.map((t: any) => t.status).sort()).toEqual(["canceled", "posted"]);
    expect((await app.inject({ method: "POST", url: `/api/targets/${t1}/resolve`, payload: { status: "posted" } })).statusCode).toBe(409);
  });

  it("post now hands the target to the scheduler", async () => {
    const db = tempDb();
    const calls: number[] = [];
    const app = await buildApp({ db, postNow: async (id) => void calls.push(id) });
    expect((await app.inject({ method: "POST", url: "/api/targets/7/post-now" })).statusCode).toBe(200);
    expect(calls).toEqual([7]);
  });

  it("deletes a draft and its queued posts, but not one that's posting or unsure", async () => {
    const { db, app, x, media } = await setup();
    const at = Date.now() + 3_600_000;
    const make = async () => (await app.inject({ method: "POST", url: "/api/drafts", payload: { caption: "hi", mediaIds: [media.id], targets: [{ accountId: x, scheduledAt: at }] } })).json();
    const d = await make();
    await app.inject({ method: "POST", url: `/api/drafts/${d.id}/approve` });
    expect((await app.inject({ method: "DELETE", url: `/api/drafts/${d.id}` })).statusCode).toBe(204);
    expect((await app.inject(`/api/drafts/${d.id}`)).statusCode).toBe(404);
    expect((await app.inject("/api/queue")).json()).toEqual([]);
    expect((await app.inject(`/api/media/${media.id}`)).statusCode).toBe(200);
    expect((await app.inject({ method: "DELETE", url: `/api/drafts/${d.id}` })).statusCode).toBe(404);
    for (const status of ["posting", "unsure"]) {
      const busy = await make();
      db.prepare("update draft_targets set status = ? where draft_id = ?").run(status, busy.id);
      const res = await app.inject({ method: "DELETE", url: `/api/drafts/${busy.id}` });
      expect(res.statusCode).toBe(409);
    }
  });
});
