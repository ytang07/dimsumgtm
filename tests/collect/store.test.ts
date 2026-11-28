import { describe, expect, it } from "vitest";
import { saveRecords, lastSuccessfulCollect } from "../../server/collect/store";
import { AnalyticsRecord } from "../../server/connectors/analytics";
import { addAccount, tempDb } from "../helpers/db";

const post = (extra: object = {}) =>
  AnalyticsRecord.parse({ type: "post", sourceUrl: "https://x.com/me", url: "https://x.com/me/status/1", externalId: "1", format: "text", likes: "10", ...extra });

function run(db: ReturnType<typeof tempDb>) {
  return Number(db.prepare("insert into runs (job, status, started_at) values ('collect', 'running', 1)").run().lastInsertRowid);
}

describe("saveRecords", () => {
  it("upserts the same post across runs and adds a snapshot each time", () => {
    const db = tempDb();
    const acc = addAccount(db);
    const r1 = saveRecords(db, { runId: run(db), accountId: acc, records: [post({ text: "hello world" })], capturedAt: new Date(1000) });
    const r2 = saveRecords(db, { runId: run(db), accountId: acc, records: [post({ likes: "12" })], capturedAt: new Date(2000) });
    expect(r1).toMatchObject({ posts: 1, snapshots: 1 });
    expect(r1.newPostIds).toHaveLength(1);
    expect(r2.newPostIds).toEqual([]);
    expect((db.prepare("select count(*) n from posts").get() as any).n).toBe(1);
    expect((db.prepare("select count(*) n from post_metric_snapshots").get() as any).n).toBe(2);
    expect((db.prepare("select text from posts").get() as any).text).toBe("hello world");
  });

  it("stores account snapshots", () => {
    const db = tempDb();
    const acc = addAccount(db);
    saveRecords(db, {
      runId: run(db),
      accountId: acc,
      records: [AnalyticsRecord.parse({ type: "account", sourceUrl: "https://x.com/me", followers: "1.2K" })],
      capturedAt: new Date(5),
    });
    expect(db.prepare("select followers, captured_at from account_snapshots").get()).toEqual({ followers: 1200, captured_at: 5 });
  });
});

describe("lastSuccessfulCollect", () => {
  it("is the finish time of the latest done worker for the account", () => {
    const db = tempDb();
    const acc = addAccount(db);
    expect(lastSuccessfulCollect(db, acc)).toBeNull();
    const r = run(db);
    db.prepare("insert into run_workers (run_id, account_id, label, status, finished_at) values (?, ?, 'X', 'done', 777)").run(r, acc);
    db.prepare("insert into run_workers (run_id, account_id, label, status, finished_at) values (?, ?, 'X', 'failed', 999)").run(r, acc);
    expect(lastSuccessfulCollect(db, acc)?.getTime()).toBe(777);
  });
});
