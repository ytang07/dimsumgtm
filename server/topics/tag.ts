import type { Db } from "../db/client";
import type { ModelProvider } from "../providers/types";

const BATCH = 20;

export function activeTopics(db: Db): string[] {
  return (db.prepare("select name from topics where status = 'active' and user_id = 'local' order by name").all() as { name: string }[]).map((t) => t.name);
}

// Whole-word, case-insensitive; "#databricks" counts as naming "Databricks".
export function namesTopic(text: string, topic: string): boolean {
  const esc = topic.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
  return new RegExp(`(^|[^\\p{L}\\p{N}])${esc}($|[^\\p{L}\\p{N}])`, "iu").test(text);
}

export async function tagNewPosts(db: Db, provider: ModelProvider, postIds: number[]) {
  const posts = postIds.length
    ? (db.prepare(`select id, text from posts where id in (${postIds.map(() => "?").join(",")})`).all(...postIds) as { id: number; text: string | null }[])
    : [];
  const markUntagged = db.prepare("update posts set untagged = 1 where id = ?");
  const withText = posts.filter((p) => (p.text ?? "").trim().length >= 3);
  const noText = posts.filter((p) => !withText.includes(p));
  noText.forEach((p) => markUntagged.run(p.id));

  const topicId = new Map((db.prepare("select id, name, status from topics where user_id = 'local'").all() as any[]).map((t) => [t.name.toLowerCase(), t]));
  const insertTag = db.prepare("insert or ignore into post_topics (post_id, topic_id, set_by) values (?, ?, 'model')");
  const insertSuggestion = db.prepare("insert or ignore into topics (name, status) values (?, 'suggested')");
  const active = activeTopics(db);
  const suggested = new Set<string>();
  const taggedIds = new Set<number>();

  for (let i = 0; i < withText.length; i += BATCH) {
    const batch = withText.slice(i, i + BATCH);
    const out = await provider.generate({
      system:
        `You tag social media posts by topic. Use only these topics: ${active.length ? active.map((t) => `"${t}"`).join(", ") : "(none yet)"}.\n` +
        "A post can have several topics or none.\n" +
        "Also suggest up to 10 new topics that aren't in the list. Include specific technologies, products, companies and frameworks the posts name " +
        '(for example "Databricks", "MCP", "LangGraph"), using their proper names, as well as broader themes of 2–4 words that would group several posts.',
      messages: [{ role: "user", content: [{ type: "text", text: batch.map((p) => `Post ${p.id}:\n${(p.text ?? "").slice(0, 1200)}`).join("\n\n---\n\n") }] }],
      tools: [
        {
          name: "tag_posts",
          description: "Return the topics for each post and any suggested new topics.",
          parameters: {
            type: "object",
            properties: {
              tags: { type: "array", items: { type: "object", properties: { postId: { type: "number" }, topics: { type: "array", items: { type: "string" } } }, required: ["postId", "topics"] } },
              suggestions: { type: "array", items: { type: "string" } },
            },
            required: ["tags", "suggestions"],
          },
        },
      ],
      forceTool: "tag_posts",
      maxTokens: 2048,
    });
    const args = (out.toolCalls.find((c) => c.name === "tag_posts")?.args ?? {}) as { tags?: { postId: number; topics: string[] }[]; suggestions?: string[] };
    const allowedIds = new Set(batch.map((p) => p.id));
    db.transaction(() => {
      for (const t of args.tags ?? []) {
        if (!allowedIds.has(Number(t.postId))) continue;
        for (const name of t.topics ?? []) {
          const topic = topicId.get(String(name).toLowerCase());
          if (topic?.status !== "active") continue;
          insertTag.run(Number(t.postId), topic.id);
          taggedIds.add(Number(t.postId));
        }
      }
      // A post that names a topic outright always gets it, whatever the model said.
      for (const p of batch) {
        for (const name of active) {
          if (!namesTopic(p.text ?? "", name)) continue;
          insertTag.run(p.id, topicId.get(name.toLowerCase()).id);
          taggedIds.add(p.id);
        }
      }
      for (const s of args.suggestions ?? []) {
        const name = String(s).trim().slice(0, 60);
        if (!name || topicId.has(name.toLowerCase())) continue;
        insertSuggestion.run(name);
        topicId.set(name.toLowerCase(), { name, status: "suggested" });
        suggested.add(name);
      }
    })();
  }
  return { tagged: taggedIds.size, untagged: noText.length, suggested: [...suggested] };
}
