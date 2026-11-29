import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startCollect, type CollectDeps } from "../../server/jobs/collect";
import { DEFAULT_SETTINGS } from "../../server/config";
import type { AgentResult, RunAgentOpts } from "../../server/engine/loop";
import { createRunManager } from "../../server/runs/manager";
import { testConnector } from "../helpers/connector";
import { addAccount, addLogin, tempDb } from "../helpers/db";
import { fakePool } from "../helpers/fake-runtime";
import { scriptedProvider } from "../helpers/scripted-provider";

const postItem = (id: string) => ({ type: "post", sourceUrl: "http://127.0.0.1/a", url: `http://127.0.0.1/p/${id}`, externalId: id, format: "text", text: `post ${id}`, likes: "5" });

function setup(opts: { connectors: ReturnType<typeof testConnector>[]; agent?: (o: RunAgentOpts) => Promise<AgentResult>; pool?: ReturnType<typeof fakePool> }) {
  const db = tempDb();
  const runs = createRunManager(db);
  const agentCalls: RunAgentOpts[] = [];
  const tagged: number[][] = [];
  const deps: CollectDeps = {
    db,
    runs,
    browsers: opts.pool ?? fakePool(),
    home: "/ah",
    connectors: opts.connectors,
    providerFor: () => scriptedProvider(["unused"]),
    artifactsDir: mkdtempSync(join(tmpdir(), "ah-art-")),
    settings: () => DEFAULT_SETTINGS,
    tagNewPosts: async (_db, _p, ids) => {
      tagged.push(ids);
      return { tagged: ids.length, untagged: 0, suggested: [] };
    },
    runAgent: async (o) => {
      agentCalls.push(o);
      return opts.agent ? opts.agent(o) : { status: "done", records: [postItem("a1")], usage: { inputTokens: 5, outputTokens: 1 } };
    },
  };
  for (const c of opts.connectors) {
    db.prepare("insert into connector_settings (connector_id, mode, status) values (?, ?, 'signed_in')").run(c.id, c.defaultMode);
    addLogin(db, c.id);
  }
  return { db, runs, deps, agentCalls, tagged, pool: deps.browsers as ReturnType<typeof fakePool> };
}

const workerStatuses = (db: any, id: number) => db.prepare("select label, status, error from run_workers where run_id = ? order by id").all(id);

describe("collect job", () => {
  it("two logins on one site run in two profiles at once", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const waiting: string[] = [];
    const pool = fakePool({
      onNewPage: async (dir) => {
        waiting.push(dir);
        if (waiting.length === 2) release();
        await gate;
      },
    });
    const { db, runs, deps } = setup({ connectors: [testConnector()], pool });
    const second = addLogin(db, "test");
    addAccount(db, "test", "one");
    addAccount(db, "test", "two", "personal", second);
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(new Set(waiting)).toEqual(new Set(["/ah/profiles/test-1", `/ah/profiles/test-${second}`]));
    expect(workerStatuses(db, id).filter((w: any) => w.label !== "Topics").map((w: any) => w.status)).toEqual(["done", "done"]);
  });

  it("a signed-out login doesn't stop the other", async () => {
    const c = testConnector({ auth: { loginUrl: "http://127.0.0.1/login", checkSignedIn: async (page: any) => ({ signedIn: !page.__dir.endsWith("-2") }) } });
    const { db, runs, deps } = setup({ connectors: [c] });
    const second = addLogin(db, "test");
    expect(second).toBe(2);
    addAccount(db, "test", "one");
    addAccount(db, "test", "two", "personal", second);
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id).filter((w: any) => w.label !== "Topics").map((w: any) => w.status)).toEqual(["done", "signed_out"]);
    expect((db.prepare("select status from logins order by id").all() as any[]).map((l) => l.status)).toEqual(["signed_in", "signed_out"]);
  });

  it("skips accounts with no login or a signed-out login", async () => {
    const { db, runs, deps, pool } = setup({ connectors: [testConnector()] });
    const out = addLogin(db, "test", "signed_out");
    addAccount(db, "test", "orphan", "personal", null);
    addAccount(db, "test", "out", "personal", out);
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect((db.prepare("select error from runs where id = ?").get(id) as any).error).toMatch(/No signed-in accounts/);
    expect(pool.dirs).toEqual([]);
  });

  it("a signed-out account doesn't stop the others", async () => {
    const out = testConnector({ id: "out", name: "Out", auth: { loginUrl: "http://127.0.0.1/login", checkSignedIn: async () => ({ signedIn: false }) } });
    const ok = testConnector({ id: "ok", name: "Ok" });
    const { db, runs, deps } = setup({ connectors: [out, ok] });
    addAccount(db, "out", "o");
    addAccount(db, "ok", "k");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    const ws = workerStatuses(db, id);
    expect(ws.find((w: any) => w.label.startsWith("Out")).status).toBe("signed_out");
    expect(ws.find((w: any) => w.label.startsWith("Ok")).status).toBe("done");
    expect((db.prepare("select count(*) n from posts").get() as any).n).toBe(1);
  });

  it("falls back to the agent when run() returns invalid data, saving nothing from run()", async () => {
    const c = testConnector();
    c.capabilities["analytics.read"].run = async () => [{ type: "post", sourceUrl: "http://127.0.0.1/a", url: "nope" }];
    const { db, runs, deps, agentCalls } = setup({ connectors: [c] });
    addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(agentCalls).toHaveLength(1);
    const logs = db.prepare("select payload from run_steps where kind = 'log'").all() as any[];
    expect(logs.some((l) => l.payload.includes("didn't match"))).toBe(true);
    expect((db.prepare("select external_id from posts").all() as any[]).map((p) => p.external_id)).toEqual(["a1"]);
  });

  it("uses run() output when it's valid and skips the agent", async () => {
    const c = testConnector();
    c.capabilities["analytics.read"].run = async () => [postItem("d1")];
    const { db, runs, deps, agentCalls } = setup({ connectors: [c] });
    addAccount(db, "test", "me");
    await runs.waitFor(startCollect(deps, { modelId: 1 }));
    expect(agentCalls).toHaveLength(0);
    expect((db.prepare("select external_id from posts").get() as any).external_id).toBe("d1");
  });

  it("fails the worker when both run() and the agent fail", async () => {
    const c = testConnector();
    c.capabilities["analytics.read"].run = async () => {
      throw new Error("selector gone");
    };
    const { db, runs, deps } = setup({ connectors: [c], agent: async () => ({ status: "failed", records: [], error: "step limit (40) reached", usage: { inputTokens: 1, outputTokens: 1 } }) });
    addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id)[0]).toMatchObject({ status: "failed", error: "step limit (40) reached" });
  });

  it("paces backfill at 2x and tags exactly the new posts", async () => {
    const { db, runs, deps, agentCalls, tagged } = setup({ connectors: [testConnector()] });
    addAccount(db, "test", "me");
    await runs.waitFor(startCollect(deps, { modelId: 1 }));
    expect(agentCalls[0].paceFactor).toBe(2);
    const ids = (db.prepare("select id from posts").all() as any[]).map((p) => p.id);
    expect(tagged).toEqual([ids]);
  });

  it("fails desktop-mode workers with a clear message", async () => {
    const { db, runs, deps } = setup({ connectors: [testConnector()] });
    addAccount(db, "test", "me");
    db.prepare("update connector_settings set mode = 'desktop' where connector_id = 'test'").run();
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id)[0]).toMatchObject({ status: "failed", error: "Desktop mode is not available yet" });
  });

  it("skips excluded accounts and disabled connectors", async () => {
    const off = testConnector({ id: "off", name: "Off" });
    const { db, runs, deps } = setup({ connectors: [testConnector(), off] });
    const a = addAccount(db, "test", "me");
    addAccount(db, "test", "page");
    addAccount(db, "off", "x");
    db.prepare("update accounts set included = 0 where id != ? and platform = 'test'").run(a);
    db.prepare("update connector_settings set enabled = 0 where connector_id = 'off'").run();
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id).filter((w: any) => w.label !== "Topics")).toHaveLength(1);
  });

  it("only collects from sites marked signed in, and never opens the others", async () => {
    const opened: string[] = [];
    const never = testConnector({ id: "never", name: "Never", auth: { loginUrl: "http://127.0.0.1/login", checkSignedIn: async () => (opened.push("never"), { signedIn: true }) } });
    const { db, runs, deps } = setup({ connectors: [testConnector(), never] });
    db.prepare("update logins set status = 'unknown' where platform = 'never'").run();
    addAccount(db, "test", "me");
    addAccount(db, "never", "n");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    const labels = workerStatuses(db, id).map((w: any) => w.label).filter((l: string) => l !== "Topics");
    expect(labels).toEqual(["Test: @me"]);
    expect(opened).toEqual([]);
  });

  it("fails clearly when no site is signed in", async () => {
    const { db, runs, deps } = setup({ connectors: [testConnector()] });
    db.prepare("update logins set status = 'signed_out'").run();
    addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect((db.prepare("select error from runs where id = ?").get(id) as any).error).toMatch(/No signed-in accounts/);
  });

  it("with a query, keeps only your posts that mention it, and doesn't move the incremental window", async () => {
    const { db, runs, deps, agentCalls } = setup({
      connectors: [testConnector()],
      agent: async () => ({
        status: "done",
        records: [
          { type: "account", sourceUrl: "http://127.0.0.1/a", followers: "100" },
          { ...postItem("p1"), text: "Shipping AI Agents at work" },
          { ...postItem("p2"), text: "Lunch photos" },
          { ...postItem("p3"), text: "notes on evals" },
        ] as any,
        usage: { inputTokens: 1, outputTokens: 1 },
      }),
    });
    const acc = addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1, query: "ai agents, evals" });
    await runs.waitFor(id);
    const ids = (db.prepare("select external_id from posts order by external_id").all() as any[]).map((r) => r.external_id);
    expect(ids).toEqual(["p1", "p3"]);
    expect(agentCalls[0].instructions).toContain('"ai agents", "evals"');
    const { lastSuccessfulCollect } = await import("../../server/collect/store");
    expect(lastSuccessfulCollect(db, acc)).toBeNull();
  });

  it("a run that records no posts fails, so the next run goes back again", async () => {
    const { db, runs, deps } = setup({
      connectors: [testConnector()],
      agent: async () => ({ status: "done", records: [{ type: "account", sourceUrl: "http://127.0.0.1/a", followers: "240" }], usage: { inputTokens: 1, outputTokens: 1 } }),
    });
    const acc = addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id)[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/No posts were recorded/) });
    expect((db.prepare("select count(*) n from account_snapshots").get() as any).n).toBe(1);
    const { lastSuccessfulCollect } = await import("../../server/collect/store");
    expect(lastSuccessfulCollect(db, acc)).toBeNull();
  });

  it("saves a cut-off built-in read but doesn't count it as a full run", async () => {
    const c = testConnector();
    c.capabilities["analytics.read"].run = async () => Object.assign([postItem("p1")], { incomplete: "The Chrome window was closed" });
    const { db, runs, deps, agentCalls } = setup({ connectors: [c] });
    const acc = addAccount(db, "test", "me");
    const id = startCollect(deps, { modelId: 1 });
    await runs.waitFor(id);
    expect(workerStatuses(db, id)[0]).toMatchObject({ status: "failed", error: expect.stringMatching(/closed/) });
    expect((db.prepare("select count(*) n from posts").get() as any).n).toBe(1);
    expect(agentCalls).toHaveLength(0);
    const { lastSuccessfulCollect } = await import("../../server/collect/store");
    expect(lastSuccessfulCollect(db, acc)).toBeNull();
  });
});

