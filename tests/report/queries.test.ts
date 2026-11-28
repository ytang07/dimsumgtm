import { describe, expect, it } from "vitest";
import { accountSummary, queryPosts, segmentPosts } from "../../server/report/queries";
import { addAccount, tempDb } from "../helpers/db";

const D = (s: string) => Date.parse(s);

function seed() {
  const db = tempDb();
  const li = addAccount(db, "linkedin", "me");
  const x = addAccount(db, "x", "me");
  const topic = (name: string) => Number(db.prepare("insert into topics (name, status) values (?, 'active')").run(name).lastInsertRowid);
  const ai = topic("AI agents");
  const hiring = topic("hiring");
  const post = (acc: number, ext: string, published: string, topics: number[], first: object, latest: object) => {
    const id = Number(db.prepare("insert into posts (account_id, url, external_id, format, text, published_at) values (?, ?, ?, 'text', ?, ?)").run(acc, `https://e/${ext}`, ext, `text ${ext}`, D(published)).lastInsertRowid);
    topics.forEach((t) => db.prepare("insert into post_topics (post_id, topic_id, set_by) values (?, ?, 'model')").run(id, t));
    const snap = db.prepare("insert into post_metric_snapshots (post_id, captured_at, views, impressions, likes, comments, shares, saves) values (?, ?, ?, ?, ?, ?, ?, ?)");
    for (const [i, m] of [first, latest].entries()) {
      const v = { views: null, impressions: null, likes: null, comments: null, shares: null, saves: null, ...m } as any;
      snap.run(id, 1000 + i, v.views, v.impressions, v.likes, v.comments, v.shares, v.saves);
    }
    return id;
  };
  post(li, "p1", "2026-11-02", [ai], { likes: 1 }, { likes: 50, views: 1000 });
  post(li, "p2", "2026-11-10", [ai, hiring], { likes: 1 }, { likes: 10, comments: 5, saves: 5, views: 400 });
  post(li, "p3", "2026-11-20", [hiring], { likes: 1 }, { likes: 30 });
  post(x, "p4", "2026-11-21", [], { likes: 1 }, { likes: 5, views: 100 });
  post(x, "p5", "2026-08-01", [ai], { likes: 1 }, { likes: 99, views: 500 });
  const snap = db.prepare("insert into account_snapshots (account_id, captured_at, followers) values (?, ?, ?)");
  snap.run(li, D("2026-11-01"), 1000);
  snap.run(li, D("2026-11-25"), 1040);
  snap.run(x, D("2026-11-25"), 300);
  return { db, li, x };
}

describe("queryPosts", () => {
  it("sorts by the latest snapshot", () => {
    const { db } = seed();
    const rows = queryPosts(db, { sortBy: "likes", limit: 2 });
    expect(rows.map((r) => r.url)).toEqual(["https://e/p5", "https://e/p1"]);
    expect(rows[0].likes).toBe(99);
  });
  it("computes engagement rate and sorts nulls last", () => {
    const { db } = seed();
    const rows = queryPosts(db, { sortBy: "engagementRate", limit: 10, platforms: ["linkedin"] });
    const p2 = rows.find((r) => r.url === "https://e/p2")!;
    expect(p2.engagementRate).toBeCloseTo(0.05);
    expect(rows.at(-1)!.url).toBe("https://e/p3");
    expect(rows.at(-1)!.engagementRate).toBeNull();
  });
  it("filters by topic and published date", () => {
    const { db } = seed();
    const rows = queryPosts(db, { sortBy: "likes", limit: 10, topics: ["AI agents"], from: "2026-11-01", to: "2026-11-30" });
    expect(rows.map((r) => r.url).sort()).toEqual(["https://e/p1", "https://e/p2"]);
  });
});

describe("segmentPosts", () => {
  it("counts a post in each of its topics", () => {
    const { db } = seed();
    const segs = segmentPosts(db, { by: "topic", filters: { platforms: ["linkedin"] }, metric: "likes" });
    const ai = segs.find((s) => s.segment === "AI agents")!;
    const hiring = segs.find((s) => s.segment === "hiring")!;
    expect(ai).toMatchObject({ posts: 2, total: 60, median: 30, mean: 30 });
    expect(hiring).toMatchObject({ posts: 2, total: 40 });
  });
  it("segments by platform", () => {
    const { db } = seed();
    const segs = segmentPosts(db, { by: "platform", filters: {}, metric: "likes" });
    expect(segs.find((s) => s.segment === "x")).toMatchObject({ posts: 2, total: 104 });
  });
});

describe("accountSummary", () => {
  it("reports followers and change since the previous collect", () => {
    const { db, li, x } = seed();
    const rows = accountSummary(db, {});
    expect(rows.find((r) => r.accountId === li)).toMatchObject({ followers: 1040, sinceLastCollect: 40 });
    expect(rows.find((r) => r.accountId === x)).toMatchObject({ followers: 300, sinceLastCollect: null });
  });
});
