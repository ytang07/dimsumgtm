import Fastify, { type FastifyInstance } from "fastify";
import { healthRoutes } from "./routes/health";

// Each part is optional so tests can build the app with only what they need.
export interface AppDeps {}

export async function buildApp(deps: Partial<AppDeps>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(healthRoutes);
  void deps;
  return app;
}
