import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Connector } from "../connectors/define";
import { accountsFor, connectorState, discoveredFrom, saveConnectorState, upsertAccounts } from "../connectors/state";
import type { Db } from "../db/client";
import type { BrowserRuntime } from "../runtime/browser";

export const homeUrlOf = (c: Connector) => c.auth.homeUrl ?? new URL(c.auth.loginUrl).origin;

export async function checkConnector(db: Db, browser: BrowserRuntime, c: Connector) {
  const page = await browser.newPage();
  try {
    await page.goto(homeUrlOf(c), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState?.("networkidle", { timeout: 5_000 }).catch(() => {});
    const check = await c.auth.checkSignedIn(page);
    if (check.signedIn) {
      const found = c.auth.listAccounts ? await c.auth.listAccounts(page) : discoveredFrom(c, check);
      upsertAccounts(db, c.id, found.length ? found : discoveredFrom(c, check));
    }
    return saveConnectorState(db, c, { status: check.signedIn ? "signed_in" : "signed_out", checkedAt: Date.now() });
  } finally {
    await page.close().catch(() => {});
  }
}

export async function connectorRoutes(app: FastifyInstance, { db, browser, connectors }: { db: Db; browser: BrowserRuntime; connectors: Connector[] }) {
  const find = (id: string) => connectors.find((c) => c.id === id);
  const present = (c: Connector) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    modes: c.modes,
    ...connectorState(db, c),
    accounts: accountsFor(db, c.id),
  });

  app.get("/api/connectors", async () => connectors.map(present));

  app.post<{ Params: { id: string } }>("/api/connectors/:id/sign-in", async (req, reply) => {
    const c = find(req.params.id);
    if (!c) return reply.code(404).send({ error: "Unknown connector" });
    const page = await browser.newPage();
    await page.bringToFront?.().catch(() => {});
    void page.goto(c.auth.loginUrl).catch(() => {});
    return { ok: true, message: `Sign in to ${c.name} in the Agent Hub Chrome window, then press Check.` };
  });

  app.post<{ Params: { id: string } }>("/api/connectors/:id/check", async (req, reply) => {
    const c = find(req.params.id);
    if (!c) return reply.code(404).send({ error: "Unknown connector" });
    try {
      await checkConnector(db, browser, c);
      return present(c);
    } catch (err) {
      return reply.code(502).send({ error: `Couldn't check ${c.name}: ${(err as Error).message}` });
    }
  });

  const Patch = z.object({ mode: z.enum(["browser", "desktop", "api"]).optional(), enabled: z.boolean().optional() });
  app.patch<{ Params: { id: string } }>("/api/connectors/:id", async (req, reply) => {
    const c = find(req.params.id);
    if (!c) return reply.code(404).send({ error: "Unknown connector" });
    const p = Patch.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Invalid settings" });
    if (p.data.mode && !c.modes.includes(p.data.mode)) return reply.code(400).send({ error: `${c.name} doesn't support ${p.data.mode} mode` });
    saveConnectorState(db, c, p.data);
    return present(c);
  });

  app.patch<{ Params: { id: string } }>("/api/accounts/:id", async (req, reply) => {
    const p = z.object({ included: z.boolean() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Invalid" });
    db.prepare("update accounts set included = ? where id = ? and user_id = 'local'").run(p.data.included ? 1 : 0, Number(req.params.id));
    return { ok: true };
  });
}
