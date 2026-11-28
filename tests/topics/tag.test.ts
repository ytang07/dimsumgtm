import { describe, expect, it } from "vitest";
import { tagNewPosts } from "../../server/topics/tag";
import { addAccount, tempDb } from "../helpers/db";
import { call, scriptedProvider } from "../helpers/scripted-provider";

function seed() {
  const db = tempDb();
  const acc = addAccount(db);
  const post = (ext: string, text: string | null) =>
    Number(db.prepare("insert into posts (account_id, url, external_id, format, text) values (?, ?, ?, 'text', ?)").run(acc, `https://x.com/${ext}`, ext, text).lastInsertRowid);
  const topic = (name: string, status = "active") => Number(db.prepare("insert into topics (name, status) values (?, ?)").run(name, status).lastInsertRowid);
  return { db, post, topic };
}

const tagsOf = (db: any, postId: number) =>
  (db.prepare("select t.name, pt.set_by from post_topics pt join topics t on t.id = pt.topic_id where post_id = ? order by t.name").all(postId) as any[]);

describe("tagNewPosts", () => {
  it("keeps only active topics and stores suggestions, ignoring rejected ones", async () => {
    const { db, post, topic } = seed();
    topic("AI agents");
    topic("crypto", "rejected");
    const p = post("1", "Shipping our new agent framework today");
    const provider = scriptedProvider([[call("tag_posts", { tags: [{ postId: p, topics: ["AI agents", "made up"] }], suggestions: ["open source", "crypto"] }) ]]);
    const out = await tagNewPosts(db, provider, [p]);
    expect(tagsOf(db, p)).toEqual([{ name: "AI agents", set_by: "model" }]);
    expect(out.suggested).toEqual(["open source"]);
    expect((db.prepare("select status from topics where name = 'crypto'").get() as any).status).toBe("rejected");
    expect((db.prepare("select status from topics where name = 'open source'").get() as any).status).toBe("suggested");
  });

  it("marks posts without text untagged without calling the model", async () => {
    const { db, post, topic } = seed();
    topic("AI agents");
    const p = post("1", "");
    const provider = scriptedProvider([]);
    const out = await tagNewPosts(db, provider, [p]);
    expect(provider.requests).toHaveLength(0);
    expect(out.untagged).toBe(1);
    expect((db.prepare("select untagged from posts where id = ?").get(p) as any).untagged).toBe(1);
  });

  it("never removes a user's tag", async () => {
    const { db, post, topic } = seed();
    const hiring = topic("hiring");
    topic("events");
    const p = post("1", "We're hiring and hosting a meetup");
    db.prepare("insert into post_topics (post_id, topic_id, set_by) values (?, ?, 'user')").run(p, hiring);
    const provider = scriptedProvider([[call("tag_posts", { tags: [{ postId: p, topics: ["events", "hiring"] }], suggestions: [] })]]);
    await tagNewPosts(db, provider, [p]);
    expect(tagsOf(db, p)).toEqual([
      { name: "events", set_by: "model" },
      { name: "hiring", set_by: "user" },
    ]);
  });

  it("tags a post that names a topic even when the model misses it, matching whole words only", async () => {
    const { db, post, topic } = seed();
    topic("Databricks");
    topic("Omnigent");
    topic("MCP");
    const a = post("1", "Shipped on #databricks today with Omnigent");
    const b = post("2", "MCPs everywhere");
    const provider = scriptedProvider([[call("tag_posts", { tags: [], suggestions: [] })]]);
    const out = await tagNewPosts(db, provider, [a, b]);
    expect(tagsOf(db, a).map((t: any) => t.name)).toEqual(["Databricks", "Omnigent"]);
    expect(tagsOf(db, b)).toEqual([]);
    expect(out.tagged).toBe(1);
  });

  it("asks for specific technologies as well as themes", async () => {
    const { db, post } = seed();
    const p = post("1", "Running agents on Databricks");
    const provider = scriptedProvider([[call("tag_posts", { tags: [], suggestions: ["Databricks"] })]]);
    const out = await tagNewPosts(db, provider, [p]);
    expect(provider.requests[0].system).toMatch(/specific technologies/i);
    expect(out.suggested).toEqual(["Databricks"]);
  });
});

