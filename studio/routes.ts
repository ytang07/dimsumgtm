import { createReadStream, existsSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { projectRoutes } from "./create/routes";
import { isReading, addSource, refreshSource, type StudioDeps } from "./library/add";
import { getModel } from "../server/providers/registry";
import { latestModelId } from "./create/projects";
import { glossPassage, needsGloss } from "./library/gloss";
import { deleteSource, getImages, getPassage, getPassages, getSource, listSources, projectsUsing, setGloss, setMine } from "./library/store";
import { studioPaths } from "./paths";
import { styleRoutes, STYLE_UPLOAD_TYPES } from "./style/routes";
import type { SourceKind } from "./types";
import { fileName, LOOSE_TYPES, uploadMime } from "./upload";

export { whenSettled } from "./library/add";
export type { StudioDeps } from "./library/add";

const MAX_UPLOAD = 100 * 1024 * 1024;
const UPLOAD_TYPES = ["application/pdf", "text/markdown", "text/plain", "image/png", "image/jpeg", "image/webp"];
const KINDS = ["blog", "arxiv", "file"];

const modelOf = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

export async function studioRoutes(app: FastifyInstance, deps: StudioDeps) {
  const { db, config } = deps;
  // Raw bodies of the accepted types only; anything else gets Fastify's 415.
  app.addContentTypeParser(UPLOAD_TYPES, { parseAs: "buffer", bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));
  app.addContentTypeParser(STYLE_UPLOAD_TYPES, { parseAs: "buffer", bodyLimit: 20 * 1024 * 1024 }, (_req, body, done) => done(null, body));
  // Generic types shared by both upload routes; each route's own bodyLimit still applies.
  app.addContentTypeParser(LOOSE_TYPES, { parseAs: "buffer", bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));
  await styleRoutes(app, deps);
  await projectRoutes(app, deps);

  app.post<{ Body: { url?: string; modelId?: number } }>("/api/studio/sources", async (req, reply) => {
    const raw = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    let ok = false;
    try {
      ok = /^https?:$/.test(new URL(raw).protocol);
    } catch {}
    if (!ok) return reply.code(400).send({ error: "Paste a link that starts with http:// or https://" });
    return addSource(deps, { url: raw }, modelOf(req.body.modelId));
  });

  app.post<{ Querystring: { modelId?: string } }>("/api/studio/sources/upload", { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const name = fileName(req.headers["x-file-name"]) ?? "upload";
    const mime = uploadMime(req.headers["content-type"], name);
    if (!UPLOAD_TYPES.includes(mime) || !Buffer.isBuffer(req.body)) return reply.code(415).send({ error: "Upload a PDF, Markdown, plain text, PNG, JPEG or WebP file." });
    return addSource(deps, { upload: { bytes: req.body, mime, name } }, modelOf(req.query.modelId));
  });

  app.get<{ Querystring: { q?: string; kind?: string } }>("/api/studio/sources", async (req) => {
    const { q, kind } = req.query;
    return listSources(db, { q: q || undefined, kind: kind && KINDS.includes(kind) ? (kind as SourceKind) : undefined });
  });

  app.get<{ Params: { id: string } }>("/api/studio/sources/:id", async (req, reply) => {
    const source = getSource(db, Number(req.params.id));
    if (!source) return reply.code(404).send({ error: "Not found" });
    const images = getImages(db, [source.id]).map(({ path: _path, ...rest }) => rest);
    return { ...source, passages: getPassages(db, [source.id]), images };
  });

  app.patch<{ Params: { id: string }; Body: { mine?: boolean } }>("/api/studio/sources/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!getSource(db, id)) return reply.code(404).send({ error: "Not found" });
    if (typeof req.body?.mine !== "boolean") return reply.code(400).send({ error: "mine must be true or false" });
    setMine(db, id, req.body.mine);
    return getSource(db, id);
  });

  app.post<{ Params: { id: string }; Body: { modelId?: number } | undefined }>("/api/studio/sources/:id/refresh", async (req, reply) => {
    const id = Number(req.params.id);
    const source = getSource(db, id);
    if (!source) return reply.code(404).send({ error: "Not found" });
    if (isReading(id)) return reply.code(409).send({ error: "This source is still being read." });
    // A refresh replaces passage ids, which a project's claims cite.
    const projects = projectsUsing(db, id);
    if (projects.length) return reply.code(409).send({ error: "This source is used by a project. Branch the project after adding a fresh copy instead.", projects });
    if (source.kind === "file") return reply.code(400).send({ error: "Uploaded files can't be refreshed. Delete it and upload the file again." });
    return refreshSource(deps, id, modelOf(req.body?.modelId));
  });

  app.delete<{ Params: { id: string } }>("/api/studio/sources/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!getSource(db, id)) return reply.code(404).send({ error: "Not found" });
    if (isReading(id)) return reply.code(409).send({ error: "This source is still being read.", projects: [] });
    const res = deleteSource(db, id, studioPaths(config.studioDir).sources);
    if (!res.ok) return reply.code(409).send({ error: `In use by ${res.projects.join(", ")}. Projects keep the passages they cite, so this source stays while those projects exist.`, projects: res.projects });
    return { ok: true };
  });

  app.get<{ Params: { id: string } }>("/api/studio/images/:id", async (req, reply) => {
    const row = db
      .prepare("select i.path from studio_images i join studio_sources s on s.id = i.source_id where i.id = ? and s.user_id = 'local'")
      .get(Number(req.params.id)) as { path: string } | undefined;
    if (!row || !existsSync(row.path)) return reply.code(404).send({ error: "Not found" });
    return reply.type("image/png").send(createReadStream(row.path));
  });

  // A Chinese (or Japanese) passage comes with an English gloss, made once and cached.
  app.get<{ Params: { id: string }; Querystring: { modelId?: string } }>("/api/studio/passages/:id", async (req, reply) => {
    const passage = getPassage(db, Number(req.params.id));
    if (!passage) return reply.code(404).send({ error: "Not found" });
    if (!needsGloss(passage.text)) return { ...passage, gloss: null };
    if (passage.gloss) return passage;
    const modelId = modelOf(req.query.modelId) ?? latestModelId(db);
    if (modelId == null || !getModel(db, modelId)) return reply.code(400).send({ error: "Pick a model to translate this passage." });
    if (!deps.providerFor) return reply.code(400).send({ error: "No model is set up. Add one in Settings." });
    try {
      const gloss = await glossPassage(deps.providerFor(modelId), passage);
      setGloss(db, passage.id, gloss);
      return { ...passage, gloss };
    } catch (err) {
      return reply.code(502).send({ error: `Couldn't translate the passage: ${(err as Error).message}` });
    }
  });
}
