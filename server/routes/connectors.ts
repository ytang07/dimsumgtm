import { rm } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Connector } from "../connectors/define";
import { attachAccounts, createLogin, getLogin, listLogins, removeLogin, setLoginStatus, type Login } from "../connectors/logins";
import { accountsFor, connectorState, discoveredFrom, legacyLogin, saveConnectorState } from "../connectors/state";
import type { Db } from "../db/client";
import { profilePath, type BrowserPool } from "../runtime/pool";

export const homeUrlOf = (c: Connector) => c.auth.homeUrl ?? new URL(c.auth.loginUrl).origin;

export interface LoginDeps {
  db: Db;
  browsers: BrowserPool;
  home: string;
}

export class DuplicateLoginError extends Error {}

// Checks one login in its own profile and attaches the accounts it's signed in to.
export async function checkLogin(deps: LoginDeps, c: Connector, login: Login) {
  const page = await deps.browsers.for(profilePath(deps.home, login)).newPage();
  try {
    await page.goto(homeUrlOf(c), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState?.("networkidle", { timeout: 5_000 }).catch(() => {});
    const check = await c.auth.checkSignedIn(page);
    let out = { attached: [] as number[], taken: [] as { handle: string; otherLabel: string }[] };
    if (check.signedIn) {
      const listed = c.auth.listAccounts ? await c.auth.listAccounts(page) : [];
      const found = listed.length ? listed : discoveredFrom(c, check);
      out = attachAccounts(deps.db, login, found);
      // The window may now be signed in as someone else: let go of this login's other own accounts,
      // so they aren't collected in the wrong session. Pages stay (page lists can come back short),
      // and nothing is let go when the signed-in account couldn't be read.
      if (listed.length || check.handle) {
        const keep = new Set(found.map((a) => a.externalId));
        const own = deps.db.prepare("select id, external_id from accounts where login_id = ? and kind != 'company_page'").all(login.id) as { id: number; external_id: string }[];
        for (const a of own) if (!keep.has(a.external_id)) deps.db.prepare("update accounts set login_id = null where id = ?").run(a.id);
      }
    }
    const next = setLoginStatus(deps.db, login.id, check.signedIn ? "signed_in" : "signed_out");
    if (check.signedIn && !out.attached.length && out.taken.length) {
      const t = out.taken[0];
      throw new DuplicateLoginError(`${c.name} ${login.label} is signed in to ${t.handle}, which ${t.otherLabel} already has. Sign out in that window, or remove this login.`);
    }
    return { login: next, ...out };
  } finally {
    await page.close().catch(() => {});
  }
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

// Opens the login's window: a first tab naming it, then the site's sign-in page.
async function openSignIn(deps: LoginDeps, c: Connector, login: Login) {
  const runtime = deps.browsers.for(profilePath(deps.home, login));
  const text = escapeHtml(`Agent Hub: ${c.name} ${login.label.toLowerCase()}. Sign in in the next tab.`);
  const label = await runtime.newPage();
  await label
    .setContent(`<!doctype html><title>${text}</title><body style="font:16px system-ui;padding:24px">${text}</body>`)
    .catch(() => {});
  const page = await runtime.newPage();
  await page.bringToFront?.().catch(() => {});
  void page.goto(c.auth.loginUrl).catch(() => {});
}

export async function connectorRoutes(app: FastifyInstance, { db, browsers, home, connectors }: LoginDeps & { connectors: Connector[] }) {
  const deps = { db, browsers, home };
  const find = (id: string) => connectors.find((c) => c.id === id);
  const present = (c: Connector) => {
    const logins = listLogins(db, c.id);
    const accounts = accountsFor(db, c.id);
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      modes: c.modes,
      ...connectorState(db, c),
      logins: logins.map((l) => ({ ...l, accountIds: accounts.filter((a) => a.loginId === l.id).map((a) => a.id) })),
      accounts: accounts.map((a) => ({ ...a, signedIn: logins.some((l) => l.id === a.loginId && l.status === "signed_in") })),
    };
  };
  const loginOf = (id: string) => {
    const login = getLogin(db, Number(id));
    const c = login && find(login.platform);
    return login && c ? { login, c } : undefined;
  };
  const checkReply = async (reply: any, c: Connector, login: Login) => {
    try {
      const out = await checkLogin(deps, c, login);
      return { ...present(c), skipped: out.taken.map((t) => t.handle) };
    } catch (err) {
      if (err instanceof DuplicateLoginError) return reply.code(409).send({ error: err.message });
      return reply.code(502).send({ error: `Couldn't check ${c.name}: ${(err as Error).message}` });
    }
  };

  app.get("/api/connectors", async () => connectors.map(present));

  // Site-level buttons act on the site's first login, made on the shared profile if there's none.
  app.post<{ Params: { id: string } }>("/api/connectors/:id/sign-in", async (req, reply) => {
    const c = find(req.params.id);
    if (!c) return reply.code(404).send({ error: "Unknown connector" });
    await openSignIn(deps, c, legacyLogin(db, c.id));
    return { ok: true, message: `Sign in to ${c.name} in the Agent Hub Chrome window, then press Check.` };
  });

  app.post<{ Params: { id: string } }>("/api/connectors/:id/check", async (req, reply) => {
    const c = find(req.params.id);
    if (!c) return reply.code(404).send({ error: "Unknown connector" });
    const logins = listLogins(db, c.id);
    if (!logins.length) logins.push(legacyLogin(db, c.id));
    for (const login of logins) {
      try {
        await checkLogin(deps, c, login);
      } catch (err) {
        if (!(err instanceof DuplicateLoginError)) return reply.code(502).send({ error: `Couldn't check ${c.name}: ${(err as Error).message}` });
      }
    }
    return present(c);
  });

  app.post<{ Params: { id: string } }>("/api/connectors/:id/logins", async (req, reply) => {
    const c = find(req.params.id);
    if (!c || c.kind !== "site") return reply.code(404).send({ error: "Unknown connector" });
    const login = createLogin(db, c.id);
    await openSignIn(deps, c, login);
    return present(c);
  });

  app.post<{ Params: { id: string } }>("/api/logins/:id/sign-in", async (req, reply) => {
    const found = loginOf(req.params.id);
    if (!found) return reply.code(404).send({ error: "Unknown login" });
    await openSignIn(deps, found.c, found.login);
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/logins/:id/check", async (req, reply) => {
    const found = loginOf(req.params.id);
    if (!found) return reply.code(404).send({ error: "Unknown login" });
    return checkReply(reply, found.c, found.login);
  });

  app.delete<{ Params: { id: string } }>("/api/logins/:id", async (req, reply) => {
    const found = loginOf(req.params.id);
    if (!found) return reply.code(404).send({ error: "Unknown login" });
    // Closing its Chrome mid-post would leave the post unsure; mid-collection, half read.
    const busy = db
      .prepare(
        `select (select count(*) from draft_targets t join accounts a on a.id = t.account_id where a.login_id = ? and t.status = 'posting')
              + (select count(*) from run_workers w join accounts a on a.id = w.account_id where a.login_id = ? and w.status = 'running') n`,
      )
      .get(found.login.id, found.login.id) as { n: number };
    if (busy.n) return reply.code(409).send({ error: "This login is posting or collecting right now. Remove it when that's done." });
    const removed = removeLogin(db, found.login.id)!;
    if (!removed.shared) {
      const dir = resolve(profilePath(home, found.login));
      await browsers.release(dir);
      // Only ever delete a profile Agent Hub made for one login.
      const rel = relative(resolve(join(home, "profiles")), dir);
      if (rel && !rel.startsWith("..") && !rel.includes(`..${sep}`)) await rm(dir, { recursive: true, force: true });
    }
    return present(found.c);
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
