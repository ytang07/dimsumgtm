import type { AnalyticsRecord } from "../connectors/analytics";
import type { Db } from "../db/client";

const ts = (s?: string) => {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};
const n = (v: number | null | undefined) => (v === undefined ? null : v);

export function saveRecords(
  db: Db,
  { runId, accountId, records, capturedAt }: { runId: number; accountId: number; records: AnalyticsRecord[]; capturedAt: Date },
): { posts: number; newPostIds: number[]; snapshots: number } {
  const at = capturedAt.getTime();
  const findPost = db.prepare("select id from posts where account_id = ? and external_id = ?");
  const insertPost = db.prepare(
    "insert into posts (account_id, url, external_id, published_at, format, text, first_run_id) values (?, ?, ?, ?, ?, ?, ?)",
  );
  const updatePost = db.prepare(
    `update posts set url = ?, published_at = coalesce(?, published_at), format = case when ? = 'other' then format else ? end,
     text = coalesce(?, text) where id = ?`,
  );
  const insertMetric = db.prepare(
    `insert into post_metric_snapshots (post_id, run_id, captured_at, views, impressions, likes, comments, shares, saves, extra)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertAccount = db.prepare(
    `insert into account_snapshots (account_id, run_id, captured_at, followers, followers_change, profile_views, reach, impressions, window_days)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  return db.transaction(() => {
    const newPostIds: number[] = [];
    const seen = new Set<number>();
    let snapshots = 0;
    for (const r of records) {
      if (r.type === "account") {
        insertAccount.run(accountId, runId, at, n(r.followers), n(r.followersChange), n(r.profileViews), n(r.reach), n(r.impressions), r.windowDays ?? null);
        snapshots++;
        continue;
      }
      const existing = findPost.get(accountId, r.externalId) as { id: number } | undefined;
      let postId: number;
      if (existing) {
        postId = existing.id;
        updatePost.run(r.url, ts(r.publishedAt), r.format, r.format, r.text ?? null, postId);
      } else {
        postId = Number(insertPost.run(accountId, r.url, r.externalId, ts(r.publishedAt), r.format, r.text ?? null, runId).lastInsertRowid);
        newPostIds.push(postId);
      }
      seen.add(postId);
      insertMetric.run(postId, runId, at, n(r.views), n(r.impressions), n(r.likes), n(r.comments), n(r.shares), n(r.saves), r.extra ? JSON.stringify(r.extra) : null);
      snapshots++;
    }
    return { posts: seen.size, newPostIds, snapshots };
  })();
}

export function lastSuccessfulCollect(db: Db, accountId: number): Date | null {
  const row = db
    .prepare(
      `select max(w.finished_at) t from run_workers w join runs r on r.id = w.run_id
       where w.account_id = ? and w.status = 'done' and r.job = 'collect' and json_extract(r.params, '$.query') is null`,
    )
    .get(accountId) as { t: number | null };
  return row.t ? new Date(row.t) : null;
}
