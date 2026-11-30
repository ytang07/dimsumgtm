import { createReadStream, existsSync, readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { getAsset, saveAsset, toPng, UnsupportedImageError, type AssetRole, type AssetRow } from "../assets";
import { studioPaths } from "../paths";
import type { StudioDeps } from "../library/add";
import { sampleLogoColors } from "./colors";
import { addRule, BUILTIN_FONTS, deleteRule, getBrand, getRule, listRules, saveBrand, SettingsPatch, undoRule, updateRule } from "./store";

export const STYLE_UPLOAD_TYPES = ["image/svg+xml", "font/ttf", "font/otf", "font/woff2"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
const FONT_TYPES = ["font/ttf", "font/otf", "font/woff2"];
const MAX_ASSET = 20 * 1024 * 1024;

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i);
const font = z.union([z.object({ builtin: z.enum(BUILTIN_FONTS) }).strict(), z.object({ assetId: z.number().int() }).strict()]);
const Put = z.object({
  kit: z
    .object({
      colors: z.object({ primary: hexColor, accent: hexColor, surface: hexColor, text: hexColor, muted: hexColor }).partial().strict(),
      fonts: z.object({ heading: font, body: font }).partial().strict(),
      handles: z.array(z.string().trim().min(1).max(100)),
      logoAssetId: z.number().int().nullable(),
      headshotAssetId: z.number().int().nullable(),
      ownDomains: z.array(z.string().trim().min(1).max(253)),
      placement: z
        .object({ logo: z.enum(["cover-closing", "all", "none"]), headshot: z.enum(["cover-closing", "none"]), handle: z.enum(["cover-closing", "all"]) })
        .partial()
        .strict(),
    })
    .partial()
    .strict()
    .optional(),
  settings: SettingsPatch.optional(),
});
const Text = z.object({ text: z.string().trim().min(1).max(1000) });

const meta = (a: AssetRow) => ({ id: a.id, mime: a.mime, name: a.name });
const isRole = (r: unknown): r is AssetRole => r === "logo" || r === "headshot" || r === "font";

export async function styleRoutes(app: FastifyInstance, deps: StudioDeps) {
  const { db, config } = deps;
  const bad = (reply: any, msg: string) => reply.code(400).send({ error: msg });

  const snapshot = () => {
    const brand = getBrand(db);
    const one = (id: number | null) => {
      const a = id == null ? undefined : getAsset(db, id);
      return a ? meta(a) : undefined;
    };
    const fonts = (db.prepare("select id from studio_assets where role = 'font' and user_id = 'local' order by id").all() as { id: number }[]).map((r) => one(r.id)!);
    return { ...brand, rules: listRules(db), assets: { logo: one(brand.kit.logoAssetId), headshot: one(brand.kit.headshotAssetId), fonts } };
  };

  app.get("/api/studio/style", async () => snapshot());

  app.put("/api/studio/style", async (req, reply) => {
    const r = Put.safeParse(req.body);
    if (!r.success) return bad(reply, r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
    const { kit, settings } = r.data;
    const wrong = (id: number | null | undefined, role: AssetRole) => id != null && getAsset(db, id)?.role !== role;
    const fontIds = [kit?.fonts?.heading, kit?.fonts?.body].flatMap((f) => (f && "assetId" in f ? [f.assetId] : []));
    if (wrong(kit?.logoAssetId, "logo") || wrong(kit?.headshotAssetId, "headshot") || fontIds.some((id) => wrong(id, "font"))) return bad(reply, "That file isn't the right kind for this spot in the style guide.");
    saveBrand(db, { kit, settings } as Parameters<typeof saveBrand>[1]);
    return snapshot();
  });

  app.post<{ Querystring: { role?: string } }>("/api/studio/style/assets", { bodyLimit: MAX_ASSET }, async (req, reply) => {
    const role = req.query.role;
    const mime = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (!isRole(role)) return bad(reply, "role must be logo, headshot or font");
    if (!Buffer.isBuffer(req.body) || !(role === "font" ? FONT_TYPES : IMAGE_TYPES).includes(mime)) {
      return reply.code(415).send({ error: role === "font" ? "Upload a TTF, OTF or WOFF2 font." : "Upload a PNG, JPEG, WebP or SVG image." });
    }
    // The mime header isn't trusted for images: the bytes have to decode.
    if (role !== "font") {
      try {
        await toPng(req.body);
      } catch (e) {
        if (e instanceof UnsupportedImageError) return reply.code(415).send({ error: e.message });
        throw e;
      }
    }
    const rawName = req.headers["x-file-name"];
    let name: string | undefined;
    if (typeof rawName === "string") {
      try {
        name = decodeURIComponent(rawName).slice(0, 200);
      } catch {
        name = rawName.slice(0, 200);
      }
    }
    const asset = saveAsset(db, studioPaths(config.studioDir).assets, req.body, mime, role, name);
    if (role === "logo") saveBrand(db, { kit: { logoAssetId: asset.id, colorsSampled: false } });
    if (role === "headshot") saveBrand(db, { kit: { headshotAssetId: asset.id } });
    return meta(asset);
  });

  app.post("/api/studio/style/sample-colors", async (_req, reply) => {
    const id = getBrand(db).kit.logoAssetId;
    const logo = id == null ? undefined : getAsset(db, id);
    if (!logo || !existsSync(logo.path)) return bad(reply, "Upload a logo first.");
    const { png } = await toPng(readFileSync(logo.path));
    const found = await sampleLogoColors(png);
    const roles = Object.keys(found).filter((k) => found[k as keyof typeof found]);
    if (!found.primary && !found.accent) return reply.code(400).send({ error: "Couldn't find a blue or a yellow in this logo.", found: roles });
    const colors = Object.fromEntries(Object.entries(found).filter(([, v]) => v));
    saveBrand(db, { kit: { colors: colors as any, colorsSampled: true } });
    return { ...snapshot(), found: roles };
  });

  app.post("/api/studio/style/rules", async (req, reply) => {
    const r = Text.safeParse(req.body);
    if (!r.success) return bad(reply, "Write the rule as some text.");
    return addRule(db, r.data.text);
  });
  app.patch<{ Params: { id: string } }>("/api/studio/style/rules/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (getRule(db, id)?.status !== "active") return reply.code(404).send({ error: "Not found" });
    const r = Text.safeParse(req.body);
    if (!r.success) return bad(reply, "Write the rule as some text.");
    return updateRule(db, id, r.data.text);
  });
  app.delete<{ Params: { id: string } }>("/api/studio/style/rules/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!getRule(db, id)) return reply.code(404).send({ error: "Not found" });
    deleteRule(db, id);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/studio/style/rules/:id/undo", async (req, reply) => {
    const id = Number(req.params.id);
    if (!getRule(db, id)) return reply.code(404).send({ error: "Not found" });
    return { rules: undoRule(db, id) };
  });

  app.get<{ Params: { id: string } }>("/api/studio/assets/:id", async (req, reply) => {
    const a = getAsset(db, Number(req.params.id));
    if (!a || !existsSync(a.path)) return reply.code(404).send({ error: "Not found" });
    // Uploaded SVGs can carry scripts: serve them inert.
    reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox").header("X-Content-Type-Options", "nosniff");
    return reply.type(a.mime).send(createReadStream(a.path));
  });
}
