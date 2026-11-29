import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { loadConfig } from "../../server/config";
import { tempDb } from "../helpers/db";
import { PNG } from "../helpers/media";

describe("media routes", () => {
  it("uploads, refuses unknown types, and serves the file back", async () => {
    const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
    const app = await buildApp({ db: tempDb(), config });
    const up = await app.inject({ method: "POST", url: "/api/media", headers: { "content-type": "image/png", "x-file-name": "a.png" }, payload: PNG });
    expect(up.statusCode).toBe(200);
    expect(up.json()).toMatchObject({ kind: "image", name: "a.png" });
    expect(up.json().path).toBeUndefined();
    const bad = await app.inject({ method: "POST", url: "/api/media", headers: { "content-type": "text/plain" }, payload: "hi" });
    expect(bad.statusCode).toBe(415);
    const got = await app.inject(`/api/media/${up.json().id}`);
    expect(got.statusCode).toBe(200);
    expect(got.rawPayload.equals(PNG)).toBe(true);
  });
});
