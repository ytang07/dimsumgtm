import Fastify, { type FastifyInstance } from "fastify";
import type { Config, Secrets } from "./config";
import type { Connector } from "./connectors/define";
import type { Db } from "./db/client";
import type { RunManager } from "./runs/manager";
import type { BrowserPool } from "./runtime/pool";
import { connectorRoutes } from "./routes/connectors";
import { healthRoutes } from "./routes/health";
import { modelRoutes } from "./routes/models";
import { runRoutes } from "./routes/runs";
import { topicRoutes } from "./routes/topics";
import { reportRoutes } from "./routes/reports";
import { settingsRoutes } from "./routes/settings";
import { jobRoutes } from "./routes/jobs";
import { mediaRoutes } from "./routes/media";
import { draftRoutes } from "./routes/drafts";
import { tagNewPosts } from "./topics/tag";
import { getSettings } from "./settings";
import { tmpdir } from "node:os";
import { studioRoutes } from "../studio/routes";
import { makeProviderFor, type ProviderFor } from "./providers/registry";

// Each part is optional so tests can build the app with only what they need.
export interface AppDeps {
  config: Config;
  db: Db;
  secrets: Secrets;
  runs: RunManager;
  browsers: BrowserPool;
  // Defaults to config.home; profiles live under it.
  home: string;
  connectors: Connector[];
  providerFor: ProviderFor;
  postNow: (targetId: number) => Promise<void>;
}

export async function buildApp(deps: Partial<AppDeps>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  // The API is for this Mac only: refuse other sites' pages (Origin) and DNS-rebinding hosts (Host).
  const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
  const hostOf = (v: string) => {
    try {
      return new URL(v.includes("://") ? v : `http://${v}`).hostname;
    } catch {
      return "";
    }
  };
  app.addHook("onRequest", async (req, reply) => {
    const host = req.headers.host;
    const origin = req.headers.origin;
    if ((host && !LOCAL.has(hostOf(host))) || (origin && origin !== "null" && !LOCAL.has(hostOf(origin))) || origin === "null") {
      return reply.code(403).send({ error: "Agent Hub only accepts requests from this computer" });
    }
  });
  await app.register(healthRoutes);
  const { db, secrets, runs, browsers, connectors, config } = deps;
  const home = deps.home ?? config?.home;
  const providerFor = deps.providerFor ?? (db && secrets ? makeProviderFor(db, secrets) : undefined);
  if (db && secrets) await app.register(async (a) => modelRoutes(a, { db, secrets }));
  if (db) await app.register(async (a) => topicRoutes(a, { db, providerFor }));
  if (db) await app.register(async (a) => settingsRoutes(a, { db }));
  if (db && config) await app.register(async (a) => mediaRoutes(a, { db, mediaDir: config.mediaDir }));
  if (db && config) await app.register(async (a) => studioRoutes(a, { db, config, providerFor }));
  if (db) await app.register(async (a) => draftRoutes(a, { db, postNow: deps.postNow, artifactsDir: config?.artifactsDir }));
  if (db && runs) await app.register(async (a) => runRoutes(a, { db, runs, config }));
  if (db && runs && providerFor) await app.register(async (a) => reportRoutes(a, { db, runs, providerFor }));
  if (db && runs && providerFor && browsers && home && connectors) {
    const collectDeps = { db, runs, browsers, home, connectors, providerFor, artifactsDir: config?.artifactsDir ?? tmpdir(), settings: () => getSettings(db), tagNewPosts };
    await app.register(async (a) => jobRoutes(a, collectDeps));
  }
  if (db && browsers && home && connectors) await app.register(async (a) => connectorRoutes(a, { db, browsers, home, connectors }));
  return app;
}
