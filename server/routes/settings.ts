import type { FastifyInstance } from "fastify";
import { SettingsSchema } from "../config";
import type { Db } from "../db/client";
import { getSettings, saveSettings } from "../settings";

export async function settingsRoutes(app: FastifyInstance, { db }: { db: Db }) {
  app.get("/api/settings", async () => getSettings(db));
  app.put("/api/settings", async (req, reply) => {
    const p = SettingsSchema.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
    saveSettings(db, p.data);
    return p.data;
  });
}
