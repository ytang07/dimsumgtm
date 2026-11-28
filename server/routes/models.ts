import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app";
import { createModel, getModel, keyNameFor, listModels, makeProviderFor, ModelInput } from "../providers/registry";

export async function modelRoutes(app: FastifyInstance, { db, secrets }: Pick<AppDeps, "db" | "secrets">) {
  const present = (m: ReturnType<typeof listModels>[number]) => ({ ...m, hasKey: !!secrets.get(keyNameFor(m.provider)) });
  const providerFor = makeProviderFor(db, secrets);

  app.get("/api/models", async () => listModels(db).map(present));

  app.post("/api/models", async (req, reply) => {
    const parsed = ModelInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues.map((i) => i.message).join("; ") });
    return present(createModel(db, parsed.data));
  });

  app.delete<{ Params: { id: string } }>("/api/models/:id", async (req) => {
    db.prepare("delete from models where id = ? and user_id = 'local'").run(Number(req.params.id));
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>("/api/models/:id/test", async (req, reply) => {
    const id = Number(req.params.id);
    if (!getModel(db, id)) return reply.code(404).send({ ok: false, error: "Model not found" });
    const started = Date.now();
    try {
      const out = await providerFor(id).generate({
        system: "Reply with the single word: ok",
        messages: [{ role: "user", content: [{ type: "text", text: "ping" }] }],
        tools: [],
        maxTokens: 16,
      });
      return { ok: true, latencyMs: Date.now() - started, reply: out.text ?? "" };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - started, error: (err as Error).message };
    }
  });
}
