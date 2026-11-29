import { existsSync } from "node:fs";
import { join } from "node:path";
import fastifyStatic from "@fastify/static";
import { buildApp } from "./app";
import { envSecrets, loadConfig } from "./config";
import { builtinConnectors } from "./connectors";
import { openDb } from "./db/client";
import { startCollect } from "./jobs/collect";
import { makeProviderFor, seedEnvModel } from "./providers/registry";
import { runningCollect } from "./routes/jobs";
import { createRunManager } from "./runs/manager";
import { createBrowserPool } from "./runtime/pool";
import { defaultModelId, weeklyCollectDue } from "./schedule";
import { getSettings } from "./settings";
import { tagNewPosts } from "./topics/tag";
import { recoverPosting } from "./publish/post";
import { postNow, startScheduler } from "./publish/scheduler";
import { createKeepAwake, createNotifier } from "./publish/system";

const config = loadConfig();
const db = openDb(config.dbPath);
const secrets = envSecrets(config.envFile);
const runs = createRunManager(db);
const recovered = runs.recoverInterrupted();
const browsers = createBrowserPool();
const browser = browsers.for(config.profileDir);
const providerFor = makeProviderFor(db, secrets);
const notify = createNotifier();
const publishDeps = { db, browser, connectors: builtinConnectors, artifactsDir: config.artifactsDir, notify, keepAwake: createKeepAwake() };
const unsure = recoverPosting(db);
if (unsure) notify(`${unsure} post(s) were interrupted. Check the Publish page.`);
seedEnvModel(db, secrets);

const app = await buildApp({
  config,
  db,
  secrets,
  runs,
  browsers,
  connectors: builtinConnectors,
  providerFor,
  postNow: (id) => postNow(publishDeps, id),
});

const webDist = join(process.cwd(), "dist", "web");
if (process.env.NODE_ENV === "production" && existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist });
  app.setNotFoundHandler((req, reply) => (req.url.startsWith("/api/") ? reply.code(404).send({ error: "Not found" }) : reply.sendFile("index.html")));
}

setInterval(() => {
  try {
    const modelId = defaultModelId(db);
    if (modelId && !runningCollect(db) && weeklyCollectDue(db)) {
      startCollect({ db, runs, browsers, home: config.home, connectors: builtinConnectors, providerFor, artifactsDir: config.artifactsDir, settings: () => getSettings(db), tagNewPosts }, { modelId });
    }
  } catch (err) {
    console.error("weekly collect failed to start:", (err as Error).message);
  }
}, 60_000).unref();

let stopScheduler = () => {};
const shutdown = async () => {
  stopScheduler();
  await browsers.closeAll().catch(() => {});
  await app.close();
  db.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await app.listen({ host: config.host, port: config.port });
stopScheduler = startScheduler(publishDeps);
console.log(`Agent Hub is running at http://${config.host}:${config.port}`);
console.log(`Data: ${config.home}${recovered ? ` (marked ${recovered} unfinished run(s) as interrupted)` : ""}`);
if (!secrets.get("ANTHROPIC_API_KEY") && !secrets.get("AZURE_OPENAI_API_KEY")) {
  console.log(`No API keys found. Copy .env.local.example to .env.local and add at least one key.`);
}
