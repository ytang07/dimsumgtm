import { createReadStream } from "node:fs";
import type { FastifyInstance } from "fastify";
import type { Db } from "../db/client";
import { getMedia, MEDIA_TYPES, publicMedia, saveMedia, UnsupportedMediaError } from "../publish/media";

export const MAX_UPLOAD = 512 * 1024 * 1024;

export async function mediaRoutes(app: FastifyInstance, { db, mediaDir }: { db: Db; mediaDir: string }) {
  // Raw bodies of the accepted types only; anything else gets Fastify's 415.
  app.addContentTypeParser(Object.keys(MEDIA_TYPES), { parseAs: "buffer", bodyLimit: MAX_UPLOAD }, (_req, body, done) => done(null, body));

  app.post("/api/media", { bodyLimit: MAX_UPLOAD }, async (req, reply) => {
    const mime = String(req.headers["content-type"] ?? "").split(";")[0].trim();
    const rawName = req.headers["x-file-name"];
    const name = typeof rawName === "string" ? decodeURIComponent(rawName).slice(0, 200) : undefined;
    try {
      return publicMedia(saveMedia(db, mediaDir, req.body as Buffer, mime, name));
    } catch (err) {
      if (err instanceof UnsupportedMediaError) return reply.code(415).send({ error: err.message });
      throw err;
    }
  });

  app.get<{ Params: { id: string } }>("/api/media/:id", async (req, reply) => {
    const m = getMedia(db, Number(req.params.id));
    if (!m) return reply.code(404).send({ error: "Not found" });
    return reply.type(m.mime).send(createReadStream(m.path));
  });
}
