import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../server/config";
import { ownDomains } from "../../studio/library/add";
import { studioRoutes } from "../../studio/routes";
import { applyExtracted, extractRules } from "../../studio/style/rules";
import { addRule, DEFAULT_KIT, deleteRule, getBrand, listRules, saveBrand, updateRule } from "../../studio/style/store";
import { tempDb } from "../helpers/db";
import { call, scriptedProvider } from "../helpers/scripted-provider";

async function setup() {
  const db = tempDb();
  const config = loadConfig({ AGENT_HUB_HOME: mkdtempSync(join(tmpdir(), "ah-")) });
  const app = Fastify();
  await app.register(async (a) => studioRoutes(a, { db, config }));
  return { db, app };
}
const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ffffff"/><rect width="90" height="100" fill="#1b4fd6"/><circle cx="150" cy="50" r="40" fill="#f6c21a"/></svg>`;

describe("brand store", () => {
  it("returns defaults until saved, then merges patches", () => {
    const db = tempDb();
    expect(getBrand(db).kit).toEqual(DEFAULT_KIT);
    saveBrand(db, { kit: { colors: { primary: "#000000" } as any, ownDomains: ["me.com"] }, settings: { slideCount: { min: 3, max: 8 } } });
    const b = getBrand(db);
    expect(b.kit.colors).toMatchObject({ primary: "#000000", accent: "#F5C518" });
    expect(b.settings).toMatchObject({ maxWordsPerSlide: 30, slideCount: { min: 3, max: 8 } });
    expect(ownDomains(db)).toEqual(["me.com"]);
  });
});

describe("rules", () => {
  it("a new rule replaces the active rule on the same subject, and undo restores it", async () => {
    const { db, app } = await setup();
    const old = addRule(db, "max 30 words per slide");
    const [added] = applyExtracted(db, { pieceOnly: "", always: [{ text: "max 25 words per slide", replaces: [old.id, 999] }], settings: { maxWordsPerSlide: 25 } }, { projectId: 1, checkin: 2 });
    expect(listRules(db).map((r) => r.text)).toEqual(["max 25 words per slide"]);
    expect(listRules(db, { includeHistory: true }).find((r) => r.id === old.id)).toMatchObject({ status: "replaced", replacedBy: added.id });
    expect(getBrand(db).settings.maxWordsPerSlide).toBe(25);
    const res = await app.inject({ method: "POST", url: `/api/studio/style/rules/${added.id}/undo` });
    expect(res.json().rules.map((r: any) => r.text)).toEqual(["max 30 words per slide"]);
    expect(listRules(db, { includeHistory: true }).find((r) => r.id === old.id)).toMatchObject({ status: "active", replacedBy: null });
  });

  it("updates and deletes", () => {
    const db = tempDb();
    const r = addRule(db, "a");
    updateRule(db, r.id, "b");
    expect(listRules(db)[0].text).toBe("b");
    deleteRule(db, r.id);
    expect(listRules(db)).toEqual([]);
  });

  it("extractRules sends active rules with ids and returns the tool args", async () => {
    const db = tempDb();
    const old = addRule(db, "max 30 words per slide");
    const args = { pieceOnly: "shorter intro", always: [{ text: "max 25 words per slide", replaces: [old.id] }], settings: { maxWordsPerSlide: 25 } };
    const p = scriptedProvider([[call("extract_rules", args)]]);
    const out = await extractRules(p, "from now on 25 words max", listRules(db), "check-in 2");
    expect(out).toEqual(args);
    expect(p.requests[0].system).toContain(`[#${old.id}] max 30 words per slide`);
    expect(p.requests[0].forceTool).toBe("extract_rules");
  });

  it("extractRules retries when settings are inconsistent", async () => {
    const bad = call("extract_rules", { pieceOnly: "", always: [], settings: { slideCount: { min: 12, max: 3 } } });
    const p = scriptedProvider([[bad], [call("extract_rules", { pieceOnly: "ok", always: [], settings: { slideCount: { min: 3, max: 12 } } })]]);
    expect((await extractRules(p, "c", [], "")).settings).toEqual({ slideCount: { min: 3, max: 12 } });
    expect(p.requests).toHaveLength(2);
  });

  it("extractRules retries once on invalid args, then throws", async () => {
    const bad = call("extract_rules", { always: [{ text: "", replaces: "x" }] });
    const p = scriptedProvider([[bad], [bad]]);
    await expect(extractRules(p, "c", [], "")).rejects.toThrow(/style rules/);
    expect(p.requests).toHaveLength(2);
    const ok = scriptedProvider([[bad], [call("extract_rules", { pieceOnly: "x", always: [], settings: {} })]]);
    expect((await extractRules(ok, "c", [], "")).pieceOnly).toBe("x");
  });
});

describe("style routes", () => {
  it("PUT /api/studio/style rejects a bad color and accepts a good one", async () => {
    const { app } = await setup();
    const bad = await app.inject({ method: "PUT", url: "/api/studio/style", payload: { kit: { colors: { primary: "blue" } } } });
    expect(bad.statusCode).toBe(400);
    const ok = await app.inject({ method: "PUT", url: "/api/studio/style", payload: { kit: { colors: { primary: "#112233" }, handles: ["@me"] } } });
    expect(ok.json().kit.colors.primary).toBe("#112233");
    expect(ok.json().kit.handles).toEqual(["@me"]);
  });

  it("uploads a logo, samples colors, and serves it without exposing paths", async () => {
    const { app } = await setup();
    const up = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=logo", headers: { "content-type": "image/svg+xml" }, payload: logoSvg });
    expect(up.statusCode).toBe(200);
    const s = await app.inject({ method: "POST", url: "/api/studio/style/sample-colors" });
    expect(s.statusCode).toBe(200);
    expect(s.json().kit).toMatchObject({ colorsSampled: true, logoAssetId: up.json().id });
    const style = (await app.inject({ url: "/api/studio/style" })).json();
    expect(style.assets.logo).toEqual({ id: up.json().id, mime: "image/svg+xml", name: null });
    expect(JSON.stringify(style)).not.toContain("path");
    const file = await app.inject({ url: `/api/studio/assets/${up.json().id}` });
    expect(file.headers["content-security-policy"]).toBe("default-src 'none'; style-src 'unsafe-inline'; sandbox");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.headers["content-type"]).toContain("image/svg+xml");
  });

  it("PUT rejects inconsistent settings and assets of the wrong role", async () => {
    const { app } = await setup();
    const put = (payload: any): Promise<{ statusCode: number }> => app.inject({ method: "PUT", url: "/api/studio/style", payload });
    expect((await put({ settings: { slideCount: { min: 12, max: 3 } } })).statusCode).toBe(400);
    expect((await put({ settings: { defaultPresets: [] } })).statusCode).toBe(400);
    expect((await put({ settings: { maxWordsPerSlide: 100000 } })).statusCode).toBe(400);
    const font = (await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "font/woff2" }, payload: Buffer.from("f") })).json();
    const logo = (await app.inject({ method: "POST", url: "/api/studio/style/assets?role=logo", headers: { "content-type": "image/svg+xml" }, payload: logoSvg })).json();
    expect((await put({ kit: { logoAssetId: font.id } })).statusCode).toBe(400);
    expect((await put({ kit: { headshotAssetId: logo.id } })).statusCode).toBe(400);
    expect((await put({ kit: { fonts: { body: { assetId: logo.id } } } })).statusCode).toBe(400);
    expect((await put({ kit: { fonts: { body: { assetId: font.id } } } })).statusCode).toBe(200);
  });

  it("sample-colors is 400 without a logo or without blue/yellow", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "POST", url: "/api/studio/style/sample-colors" })).statusCode).toBe(400);
    const grey = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#444" } }).png().toBuffer();
    await app.inject({ method: "POST", url: "/api/studio/style/assets?role=logo", headers: { "content-type": "image/png" }, payload: grey });
    const r = await app.inject({ method: "POST", url: "/api/studio/style/sample-colors" });
    expect(r.statusCode).toBe(400);
    expect(r.json().found).toEqual([]);
  });

  it("rejects an image whose bytes don't decode, and a non-font as a font", async () => {
    const { app } = await setup();
    const r = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=headshot", headers: { "content-type": "image/png" }, payload: "not an image" });
    expect(r.statusCode).toBe(415);
    const f = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "image/png" }, payload: Buffer.from("x") });
    expect(f.statusCode).toBe(415);
    const ok = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "font/woff2" }, payload: Buffer.from("fontbytes") });
    expect(ok.statusCode).toBe(200);
    expect((await app.inject({ url: "/api/studio/style" })).json().assets.fonts).toHaveLength(1);
  });

  it("takes a font's type from its file name when the browser sends a generic one", async () => {
    const { app } = await setup();
    const ttf = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "application/octet-stream", "x-file-name": "font.ttf" }, payload: Buffer.from("ttfbytes") });
    expect(ttf.statusCode).toBe(200);
    expect(ttf.json()).toMatchObject({ mime: "font/ttf", name: "font.ttf" });
    const otf = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "application/x-font-otf", "x-file-name": "font.otf" }, payload: Buffer.from("otfbytes") });
    expect(otf.json()).toMatchObject({ mime: "font/otf" });
    const md = await app.inject({ method: "POST", url: "/api/studio/style/assets?role=font", headers: { "content-type": "application/octet-stream", "x-file-name": "notes.md" }, payload: Buffer.from("x") });
    expect(md.statusCode).toBe(415);
  });

  it("manages rules over HTTP", async () => {
    const { app } = await setup();
    const r = (await app.inject({ method: "POST", url: "/api/studio/style/rules", payload: { text: "no emoji" } })).json();
    await app.inject({ method: "PATCH", url: `/api/studio/style/rules/${r.id}`, payload: { text: "no emoji ever" } });
    expect((await app.inject({ url: "/api/studio/style" })).json().rules[0].text).toBe("no emoji ever");
    await app.inject({ method: "DELETE", url: `/api/studio/style/rules/${r.id}` });
    expect((await app.inject({ url: "/api/studio/style" })).json().rules).toEqual([]);
  });
});
