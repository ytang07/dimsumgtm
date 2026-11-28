import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { DEFAULT_SETTINGS } from "../../server/config";
import { tempDb } from "../helpers/db";

describe("settings routes", () => {
  it("returns defaults, validates and round-trips", async () => {
    const app = await buildApp({ db: tempDb(), secrets: { get: () => undefined } });
    expect((await app.inject("/api/settings")).json()).toEqual(DEFAULT_SETTINGS);
    const bad = await app.inject({ method: "PUT", url: "/api/settings", payload: { ...DEFAULT_SETTINGS, backfillDays: 0 } });
    expect(bad.statusCode).toBe(400);
    const next = { ...DEFAULT_SETTINGS, backfillDays: 120, weeklyCollect: { enabled: true, weekday: 5, hour: 8 } };
    await app.inject({ method: "PUT", url: "/api/settings", payload: next });
    expect((await app.inject("/api/settings")).json()).toEqual(next);
  });
});
