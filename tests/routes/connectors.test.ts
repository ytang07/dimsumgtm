import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import type { Connector } from "../../server/connectors/define";
import type { BrowserPool } from "../../server/runtime/pool";
import { testConnector } from "../helpers/connector";
import { addAccount, addLogin, tempDb } from "../helpers/db";

// A pool whose pages remember which profile they came from.
const fakePool = () => {
  const opened: { dir: string; url?: string; html?: string }[] = [];
  const released: string[] = [];
  const asked: string[] = [];
  const pool: BrowserPool = {
    for: (dir) => {
      asked.push(dir);
      return {
        isOpen: () => true,
        close: async () => {},
        newPage: async () => {
          const rec: { dir: string; url?: string; html?: string } = { dir };
          opened.push(rec);
          return {
            goto: async (u: string) => void (rec.url = u),
            setContent: async (h: string) => void (rec.html = h),
            close: async () => {},
            bringToFront: async () => {},
            url: () => rec.url ?? "about:blank",
            on: () => {},
          } as any;
        },
      };
    },
    release: async (dir) => void released.push(dir),
    closeAll: async () => {},
  };
  return { pool, opened, released, asked };
};

const SIGNED_OUT = new Set<string>();
const FOUND = new Map<string, { externalId: string; handle: string; kind: "personal" | "company_page" }[]>();

function linkedinLike(): Connector {
  return testConnector({
    id: "li",
    name: "LinkedIn-ish",
    auth: {
      loginUrl: "http://127.0.0.1/login",
      checkSignedIn: async (page: any) => ({ signedIn: !SIGNED_OUT.has(page.__dir), handle: "me" }),
      listAccounts: async (page: any) =>
        FOUND.get(page.__dir) ?? [
          { externalId: "me", handle: "me", kind: "personal" },
          { externalId: "123", handle: "Acme", kind: "company_page" },
        ],
    },
  });
}

async function setup() {
  SIGNED_OUT.clear();
  FOUND.clear();
  const db = tempDb();
  const home = mkdtempSync(join(tmpdir(), "ah-home-"));
  const fp = fakePool();
  // Tag pages with their profile so the fake connector can answer per login.
  const pool: BrowserPool = {
    ...fp.pool,
    for: (dir) => {
      const r = fp.pool.for(dir);
      return { ...r, newPage: async () => Object.assign(await r.newPage(), { __dir: dir }) };
    },
  };
  const app = await buildApp({ db, browsers: pool, home, connectors: [linkedinLike()], secrets: { get: () => undefined } });
  return { app, db, home, ...fp };
}

const site = async (app: any) => (await app.inject("/api/connectors")).json()[0];

describe("connector routes", () => {
  it("check discovers accounts without duplicating, pages default to included", async () => {
    const { app, db } = await setup();
    await app.inject({ method: "POST", url: "/api/connectors/li/check" });
    const res = await app.inject({ method: "POST", url: "/api/connectors/li/check" });
    expect(res.json()).toMatchObject({ status: "signed_in" });
    expect((db.prepare("select count(*) n from accounts").get() as any).n).toBe(2);
    const c = await site(app);
    expect(c).toMatchObject({ id: "li", status: "signed_in", mode: "browser", enabled: true });
    expect(c.accounts.find((a: any) => a.kind === "company_page")).toMatchObject({ included: true, signedIn: true });
    expect(c.logins).toHaveLength(1);
    expect(c.logins[0].accountIds).toHaveLength(2);
  });

  it("check uses the login's own profile", async () => {
    const { app, db, home, asked } = await setup();
    const id = addLogin(db, "li", "unknown", "profiles/li-2");
    const res = await app.inject({ method: "POST", url: `/api/logins/${id}/check` });
    expect(res.statusCode).toBe(200);
    expect(asked).toContain(join(home, "profiles/li-2"));
    expect((db.prepare("select count(*) n from accounts where login_id = ?").get(id) as any).n).toBe(2);
  });

  it("check marks only that login signed out", async () => {
    const { app, db, home } = await setup();
    const one = addLogin(db, "li", "signed_in");
    addAccount(db, "li", "me", "personal", one);
    const two = addLogin(db, "li", "unknown");
    SIGNED_OUT.add(join(home, `profiles/li-${two}`));
    const c = (await app.inject({ method: "POST", url: `/api/logins/${two}/check` })).json();
    expect(c.status).toBe("signed_in");
    expect(c.logins.map((l: any) => l.status)).toEqual(["signed_in", "signed_out"]);
  });

  it("duplicate is refused", async () => {
    const { app, db, home } = await setup();
    const one = addLogin(db, "li", "signed_in");
    const meId = addAccount(db, "li", "me", "personal", one);
    db.prepare("update accounts set handle = 'me' where id = ?").run(meId);
    const two = addLogin(db, "li", "unknown");
    FOUND.set(join(home, `profiles/li-${two}`), [{ externalId: "me", handle: "me", kind: "personal" }]);
    const res = await app.inject({ method: "POST", url: `/api/logins/${two}/check` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("LinkedIn-ish Login 2 is signed in to me, which Login 1 already has. Sign out in that window, or remove this login.");
    expect((db.prepare("select login_id from accounts where id = ?").get(meId) as any).login_id).toBe(one);
  });

  it("add opens a labelled window", async () => {
    const { app, db, home, opened } = await setup();
    addLogin(db, "li", "signed_in");
    const res = await app.inject({ method: "POST", url: "/api/connectors/li/logins" });
    expect(res.statusCode).toBe(200);
    const two = res.json().logins[1];
    expect(two.label).toBe("Login 2");
    const dir = join(home, `profiles/li-${two.id}`);
    const pages = opened.filter((p) => p.dir === dir);
    expect(pages[0].html).toContain("Agent Hub: LinkedIn-ish login 2. Sign in in the next tab.");
    expect(pages[1].url).toBe("http://127.0.0.1/login");
  });

  it("sign-in opens the login page in the login's profile", async () => {
    const { app, db, home, opened } = await setup();
    const id = addLogin(db, "li", "signed_out");
    await app.inject({ method: "POST", url: `/api/logins/${id}/sign-in` });
    expect(opened.filter((p) => p.dir === join(home, `profiles/li-${id}`)).map((p) => p.url)).toContain("http://127.0.0.1/login");
  });

  it("remove keeps a shared profile", async () => {
    const { app, db, home, released } = await setup();
    mkdirSync(join(home, "chrome-profile"));
    const li = addLogin(db, "li", "signed_in", "chrome-profile");
    addLogin(db, "x", "signed_in", "chrome-profile");
    const res = await app.inject({ method: "DELETE", url: `/api/logins/${li}` });
    expect(res.statusCode).toBe(200);
    expect(existsSync(join(home, "chrome-profile"))).toBe(true);
    expect(released).toEqual([]);
  });

  it("remove deletes its own profile", async () => {
    const { app, db, home, released } = await setup();
    const id = addLogin(db, "li", "signed_in");
    const acc = addAccount(db, "li", "me", "personal", id);
    const dir = join(home, `profiles/li-${id}`);
    mkdirSync(dir, { recursive: true });
    const c = (await app.inject({ method: "DELETE", url: `/api/logins/${id}` })).json();
    expect(existsSync(dir)).toBe(false);
    expect(released).toEqual([dir]);
    expect(c.logins).toEqual([]);
    expect(c.accounts.find((a: any) => a.id === acc)).toMatchObject({ loginId: null, signedIn: false });
  });

  it("a login signed in as someone else lets go of the old account", async () => {
    const { app, db, home } = await setup();
    const one = addLogin(db, "li", "signed_in");
    const old = addAccount(db, "li", "old", "personal", one);
    const page = addAccount(db, "li", "page", "company_page", one);
    FOUND.set(join(home, `profiles/li-${one}`), [{ externalId: "new", handle: "new", kind: "personal" }]);
    const c = (await app.inject({ method: "POST", url: `/api/logins/${one}/check` })).json();
    expect(c.accounts.find((a: any) => a.id === old)).toMatchObject({ loginId: null, signedIn: false });
    // Page lists can come back short, so pages stay put.
    expect(c.accounts.find((a: any) => a.id === page).loginId).toBe(one);
    expect(c.accounts.find((a: any) => a.handle === "new").loginId).toBe(one);
  });

  it("refuses to remove a login that is posting or collecting", async () => {
    const { app, db } = await setup();
    const id = addLogin(db, "li", "signed_in");
    const acc = addAccount(db, "li", "me", "personal", id);
    const run = Number(db.prepare("insert into runs (job, status, started_at) values ('collect', 'running', 1)").run().lastInsertRowid);
    db.prepare("insert into run_workers (run_id, account_id, label, status) values (?, ?, 'w', 'running')").run(run, acc);
    const res = await app.inject({ method: "DELETE", url: `/api/logins/${id}` });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("This login is posting or collecting right now. Remove it when that's done.");
    expect((db.prepare("select count(*) n from logins where id = ?").get(id) as any).n).toBe(1);
    db.prepare("update run_workers set status = 'done'").run();
    const draft = Number(db.prepare("insert into drafts (caption) values ('x')").run().lastInsertRowid);
    db.prepare("insert into draft_targets (draft_id, account_id, scheduled_at, status) values (?, ?, 1, 'posting')").run(draft, acc);
    expect((await app.inject({ method: "DELETE", url: `/api/logins/${id}` })).statusCode).toBe(409);
  });

  it("rejects a mode the connector doesn't support", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "PATCH", url: "/api/connectors/li", payload: { mode: "api" } });
    expect(res.statusCode).toBe(400);
    const ok = await app.inject({ method: "PATCH", url: "/api/connectors/li", payload: { mode: "desktop", enabled: false } });
    expect(ok.json()).toMatchObject({ mode: "desktop", enabled: false });
  });

  it("toggles an account", async () => {
    const { app } = await setup();
    await app.inject({ method: "POST", url: "/api/connectors/li/check" });
    const acc = (await site(app)).accounts[1];
    await app.inject({ method: "PATCH", url: `/api/accounts/${acc.id}`, payload: { included: false } });
    expect((await site(app)).accounts[1].included).toBe(false);
  });
});
