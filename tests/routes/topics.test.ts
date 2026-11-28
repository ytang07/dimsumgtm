import { describe, expect, it } from "vitest";
import { buildApp } from "../../server/app";
import { addAccount, tempDb } from "../helpers/db";

describe("topic routes", () => {
  it("creates, accepts suggestions, lists posts and replaces tags as the user", async () => {
    const db = tempDb();
    const acc = addAccount(db);
    const p = Number(db.prepare("insert into posts (account_id, url, external_id, format, text, published_at) values (?, 'https://x.com/1', '1', 'text', 'hi', 5)").run(acc).lastInsertRowid);
    db.prepare("insert into topics (name, status) values ('suggested one', 'suggested')").run();
    const app = await buildApp({ db, secrets: { get: () => undefined } });
    const created = (await app.inject({ method: "POST", url: "/api/topics", payload: { name: "AI agents" } })).json();
    expect(created).toMatchObject({ name: "AI agents", status: "active" });
    const sug = (await app.inject("/api/topics")).json().find((t: any) => t.status === "suggested");
    await app.inject({ method: "PATCH", url: `/api/topics/${sug.id}`, payload: { status: "active" } });
    expect((await app.inject("/api/topics")).json().every((t: any) => t.status === "active")).toBe(true);
    await app.inject({ method: "PUT", url: `/api/posts/${p}/topics`, payload: { topicIds: [created.id] } });
    const posts = (await app.inject(`/api/posts?topic=${encodeURIComponent("AI agents")}`)).json();
    expect(posts.items).toHaveLength(1);
    expect(posts.items[0].topics).toEqual([{ id: created.id, name: "AI agents", setBy: "user" }]);
  });
});
