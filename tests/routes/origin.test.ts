import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { tempDb } from "../helpers/db";

describe("local-only guard", () => {
  it("rejects cross-site origins and foreign Host headers, allows the app itself", async () => {
    const app = await buildApp({ db: tempDb(), secrets: { get: () => undefined } });
    const evil = await app.inject({ method: "POST", url: "/api/topics", headers: { origin: "https://evil.example", host: "127.0.0.1:4317" }, payload: { name: "x" } });
    expect(evil.statusCode).toBe(403);
    const rebinding = await app.inject({ method: "GET", url: "/api/topics", headers: { host: "attacker.example:4317" } });
    expect(rebinding.statusCode).toBe(403);
    const ok = await app.inject({ method: "POST", url: "/api/topics", headers: { origin: "http://127.0.0.1:5173", host: "127.0.0.1:4317" }, payload: { name: "x" } });
    expect(ok.statusCode).toBe(200);
    const local = await app.inject({ method: "GET", url: "/api/topics", headers: { host: "localhost:4317" } });
    expect(local.statusCode).toBe(200);
  });
});
