import Fastify, { type FastifyInstance } from "fastify";
import type { Config, Secrets } from "./config";
import type { Db } from "./db/client";
import { healthRoutes } from "./routes/health";
import { modelRoutes } from "./routes/models";

// Each part is optional so tests can build the app with only what they need.
export interface AppDeps {
  config: Config;
  db: Db;
  secrets: Secrets;
}

export async function buildApp(deps: Partial<AppDeps>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(healthRoutes);
  if (deps.db && deps.secrets) {
    const { db, secrets } = deps;
    await app.register(async (a) => modelRoutes(a, { db, secrets }));
  }
  return app;
}
