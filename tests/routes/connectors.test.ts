import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import type { BrowserRuntime } from "../../server/runtime/browser";
import { testConnector } from "../helpers/connector";
import { tempDb } from "../helpers/db";

const fakeRuntime = (): BrowserRuntime & { opened: string[] } => {
  const opened: string[] = [];
  return {
    opened,
    isOpen: () => true,
    close: async () => {},
    newPage: async () => ({ goto: async (u: string) => void opened.push(u), close: async () => {}, bringToFront: async () => {}, url: () => "" }) as any,
  };
};

const linkedinLike = testConnector({
  id: "li",
  name: "LinkedIn-ish",
  auth: {
    loginUrl: "http://127.0.0.1/login",
    checkSignedIn: async () => ({ signedIn: true, handle: "me" }),
    listAccounts: async () => [
      { externalId: "me", handle: "me", kind: "personal" },
      { externalId: "123", handle: "Acme", kind: "company_page" },
    ],
  },
});

async function setup() {
  const db = tempDb();
  const browser = fakeRuntime();
  const app = await buildApp({ db, browser, connectors: [linkedinLike], secrets: { get: () => undefined } });
  return { app, db, browser };
}

describe("connector routes", () => {
  it("check discovers accounts without duplicating, pages default to included", async () => {
    const { app, db } = await setup();
    await app.inject({ method: "POST", url: "/api/connectors/li/check" });
    const res = await app.inject({ method: "POST", url: "/api/connectors/li/check" });
    expect(res.json()).toMatchObject({ status: "signed_in" });
    expect((db.prepare("select count(*) n from accounts").get() as any).n).toBe(2);
    const list = (await app.inject("/api/connectors")).json();
    expect(list[0]).toMatchObject({ id: "li", status: "signed_in", mode: "browser", enabled: true });
    expect(list[0].accounts.find((a: any) => a.kind === "company_page").included).toBe(true);
  });

  it("sign-in opens the login page", async () => {
    const { app, browser } = await setup();
    await app.inject({ method: "POST", url: "/api/connectors/li/sign-in" });
    expect(browser.opened).toEqual(["http://127.0.0.1/login"]);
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
    const acc = (await app.inject("/api/connectors")).json()[0].accounts[1];
    await app.inject({ method: "PATCH", url: `/api/accounts/${acc.id}`, payload: { included: false } });
    expect((await app.inject("/api/connectors")).json()[0].accounts[1].included).toBe(false);
  });
});
