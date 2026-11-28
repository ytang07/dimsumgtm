import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { openDb } from "../../server/db/client";
import type { Secrets } from "../../server/config";

const secrets = (keys: Record<string, string>): Secrets => ({ get: (n) => keys[n] });

async function setup(keys: Record<string, string> = { ANTHROPIC_API_KEY: "sk-SECRET", AZURE_OPENAI_API_KEY: "sk-SECRET" }) {
  const db = openDb(join(mkdtempSync(join(tmpdir(), "ah-")), "d.db"));
  const app = await buildApp({ db, secrets: secrets(keys) });
  return { app, db };
}

describe("models routes", () => {
  it("never returns API keys", async () => {
    const { app } = await setup();
    const created = await app.inject({ method: "POST", url: "/api/models", payload: { name: "Claude", provider: "anthropic", model: "claude-opus-5-5" } });
    expect(created.statusCode).toBe(200);
    const list = await app.inject({ method: "GET", url: "/api/models" });
    for (const body of [created.body, list.body]) expect(body.includes("sk-SECRET")).toBe(false);
    expect(list.json()[0]).toMatchObject({ name: "Claude", provider: "anthropic", hasKey: true });
  });

  it("rejects azure without an endpoint", async () => {
    const { app } = await setup();
    const res = await app.inject({ method: "POST", url: "/api/models", payload: { name: "Az", provider: "azure-openai", model: "gpt" } });
    expect(res.statusCode).toBe(400);
  });

  it("test reports a missing key by name", async () => {
    const { app } = await setup({});
    const created = await app.inject({ method: "POST", url: "/api/models", payload: { name: "Claude", provider: "anthropic", model: "claude-opus-5-5" } });
    const res = await app.inject({ method: "POST", url: `/api/models/${created.json().id}/test` });
    expect(res.json()).toMatchObject({ ok: false, error: "ANTHROPIC_API_KEY is not set in .env.local" });
  });

  it("deletes", async () => {
    const { app } = await setup();
    const created = await app.inject({ method: "POST", url: "/api/models", payload: { name: "Claude", provider: "anthropic", model: "m" } });
    await app.inject({ method: "DELETE", url: `/api/models/${created.json().id}` });
    expect((await app.inject({ method: "GET", url: "/api/models" })).json()).toEqual([]);
  });
});
