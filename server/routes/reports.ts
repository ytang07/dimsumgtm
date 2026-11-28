import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { parseJson } from "../db/client";
import { startReport, type ReportDeps } from "../jobs/report";
import { renderPdf } from "../report/pdf";

const reportRow = (r: any) => ({
  id: r.id,
  runId: r.run_id,
  request: r.request,
  audience: r.audience,
  markdown: r.markdown,
  warnings: parseJson<string[] | null>(r.warnings, null),
  createdAt: r.created_at,
});

const fileName = (r: any, ext: string) => `report-${new Date(r.created_at).toISOString().slice(0, 10)}-${r.id}.${ext}`;

export async function reportRoutes(app: FastifyInstance, deps: ReportDeps & { db: Db }) {
  const { db } = deps;
  const Start = z.object({ modelId: z.number().int(), request: z.string().max(4000).default(""), audience: z.enum(["me", "partner"]) });

  app.post("/api/reports", async (req, reply) => {
    const p = Start.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Pick a model and an audience" });
    return { runId: startReport(deps, p.data) };
  });

  app.get("/api/reports", async () =>
    (db.prepare("select * from reports where user_id = 'local' order by id desc limit 100").all() as any[]).map((r) => {
      const { markdown, ...rest } = reportRow(r);
      return { ...rest, preview: markdown.replace(/^>.*$/m, "").replace(/[#*>`|]/g, "").trim().slice(0, 160) };
    }),
  );

  const get = (id: string) => db.prepare("select * from reports where id = ? and user_id = 'local'").get(Number(id)) as any;

  app.get<{ Params: { id: string } }>("/api/reports/:id", async (req, reply) => {
    const r = get(req.params.id);
    return r ? reportRow(r) : reply.code(404).send({ error: "Report not found" });
  });

  app.get<{ Params: { id: string } }>("/api/reports/:id/md", async (req, reply) => {
    const r = get(req.params.id);
    if (!r) return reply.code(404).send({ error: "Report not found" });
    return reply.header("content-disposition", `attachment; filename="${fileName(r, "md")}"`).type("text/markdown; charset=utf-8").send(r.markdown);
  });

  app.get<{ Params: { id: string } }>("/api/reports/:id/pdf", async (req, reply) => {
    const r = get(req.params.id);
    if (!r) return reply.code(404).send({ error: "Report not found" });
    const pdf = await renderPdf(r.markdown, `Report ${r.id}`);
    return reply.header("content-disposition", `attachment; filename="${fileName(r, "pdf")}"`).type("application/pdf").send(pdf);
  });

  app.delete<{ Params: { id: string } }>("/api/reports/:id", async (req) => {
    db.prepare("delete from reports where id = ? and user_id = 'local'").run(Number(req.params.id));
    return { ok: true };
  });

  const Saved = z.object({ name: z.string().trim().min(1).max(80), request: z.string().max(4000), audience: z.enum(["me", "partner"]) });
  app.get("/api/saved-requests", async () => db.prepare("select id, name, request, audience from saved_requests where user_id = 'local' order by name").all());
  app.post("/api/saved-requests", async (req, reply) => {
    const p = Saved.safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Name and request are required" });
    const id = Number(db.prepare("insert into saved_requests (name, request, audience) values (?, ?, ?)").run(p.data.name, p.data.request, p.data.audience).lastInsertRowid);
    return { id, ...p.data };
  });
  app.delete<{ Params: { id: string } }>("/api/saved-requests/:id", async (req) => {
    db.prepare("delete from saved_requests where id = ? and user_id = 'local'").run(Number(req.params.id));
    return { ok: true };
  });
}
