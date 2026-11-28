import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";

describe("GET /api/health", () => {
  it("returns ok", async () => {
    const app = await buildApp({});
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    await app.close();
  });
});
