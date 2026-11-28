import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db/client";
import { MissingKeyError, type ProviderFor } from "../providers/registry";
import { tagNewPosts } from "../topics/tag";

export async function topicRoutes(app: FastifyInstance, { db, providerFor }: { db: Db; providerFor?: ProviderFor }) {
  const list = () => db.prepare("select id, name, status from topics where user_id = 'local' order by status, name").all();

  app.get("/api/topics", async () => list());

  app.post("/api/topics", async (req, reply) => {
    const p = z.object({ name: z.string().trim().min(1).max(60) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Topic name is required" });
    db.prepare("insert into topics (name, status) values (?, 'active') on conflict (user_id, name) do update set status = 'active'").run(p.data.name);
    return db.prepare("select id, name, status from topics where name = ? and user_id = 'local'").get(p.data.name);
  });

  app.patch<{ Params: { id: string } }>("/api/topics/:id", async (req, reply) => {
    const p = z.object({ status: z.enum(["active", "suggested", "rejected"]).optional(), name: z.string().trim().min(1).max(60).optional() }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Invalid" });
    const id = Number(req.params.id);
    if (p.data.status) db.prepare("update topics set status = ? where id = ?").run(p.data.status, id);
    if (p.data.name) db.prepare("update topics set name = ? where id = ?").run(p.data.name, id);
    if (p.data.status === "rejected") db.prepare("delete from post_topics where topic_id = ? and set_by = 'model'").run(id);
    return { ok: true };
  });

  // Tags every stored post against the current list; used after adding topics. Adds tags only, never removes.
  app.post("/api/topics/tag-all", async (req, reply) => {
    const p = z.object({ modelId: z.number().int() }).safeParse(req.body);
    if (!p.success || !providerFor) return reply.code(400).send({ error: "Pick a model to tag with" });
    const ids = (db.prepare("select id from posts where user_id = 'local' order by id").all() as { id: number }[]).map((r) => r.id);
    try {
      const out = await tagNewPosts(db, providerFor(p.data.modelId), ids);
      return { posts: ids.length, ...out };
    } catch (err) {
      return reply.code(err instanceof MissingKeyError ? 400 : 502).send({ error: (err as Error).message });
    }
  });

  app.delete<{ Params: { id: string } }>("/api/topics/:id", async (req) => {
    const id = Number(req.params.id);
    db.transaction(() => {
      db.prepare("delete from post_topics where topic_id = ?").run(id);
      db.prepare("delete from topics where id = ?").run(id);
    })();
    return { ok: true };
  });

  app.get<{ Querystring: Record<string, string | undefined> }>("/api/posts", async (req) => {
    const q = req.query;
    const where = ["p.user_id = 'local'"];
    const args: unknown[] = [];
    if (q.platform) where.push("a.platform = ?"), args.push(q.platform);
    if (q.account) where.push("a.id = ?"), args.push(Number(q.account));
    if (q.from) where.push("p.published_at >= ?"), args.push(Date.parse(q.from));
    if (q.to) where.push("p.published_at <= ?"), args.push(Date.parse(q.to) + 86_399_999);
    if (q.untagged === "1") where.push("not exists (select 1 from post_topics pt where pt.post_id = p.id)");
    if (q.topic) where.push("exists (select 1 from post_topics pt join topics t on t.id = pt.topic_id where pt.post_id = p.id and t.name = ?)"), args.push(q.topic);
    if (q.q) where.push("p.text like ?"), args.push(`%${q.q}%`);
    const page = Math.max(Number(q.page ?? 1), 1);
    const size = 50;
    const total = (db.prepare(`select count(*) n from posts p join accounts a on a.id = p.account_id where ${where.join(" and ")}`).get(...args) as any).n;
    const rows = db
      .prepare(
        `select p.id, p.url, p.format, p.text, p.published_at, p.untagged, a.platform, a.handle,
          m.views, m.impressions, m.likes, m.comments, m.shares, m.saves
         from posts p join accounts a on a.id = p.account_id
         left join post_metric_snapshots m on m.id = (select id from post_metric_snapshots where post_id = p.id order by captured_at desc, id desc limit 1)
         where ${where.join(" and ")} order by p.published_at desc nulls last, p.id desc limit ? offset ?`,
      )
      .all(...args, size, (page - 1) * size) as any[];
    const topicsFor = db.prepare("select t.id, t.name, pt.set_by setBy from post_topics pt join topics t on t.id = pt.topic_id where pt.post_id = ? order by t.name");
    return {
      total,
      page,
      pageSize: size,
      items: rows.map((r) => ({ ...r, publishedAt: r.published_at, untagged: !!r.untagged, topics: topicsFor.all(r.id) })),
    };
  });

  app.put<{ Params: { id: string } }>("/api/posts/:id/topics", async (req, reply) => {
    const p = z.object({ topicIds: z.array(z.number().int()) }).safeParse(req.body);
    if (!p.success) return reply.code(400).send({ error: "Invalid" });
    const id = Number(req.params.id);
    db.transaction(() => {
      db.prepare("delete from post_topics where post_id = ?").run(id);
      const ins = db.prepare("insert into post_topics (post_id, topic_id, set_by) values (?, ?, 'user')");
      p.data.topicIds.forEach((t) => ins.run(id, t));
      db.prepare("update posts set untagged = 0 where id = ?").run(id);
    })();
    return { ok: true };
  });
}
