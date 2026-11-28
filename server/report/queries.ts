import type { Db } from "../db/client";
import type { ToolSpec } from "../providers/types";

export type Metric = "views" | "impressions" | "likes" | "comments" | "shares" | "saves";
export const METRICS: Metric[] = ["views", "impressions", "likes", "comments", "shares", "saves"];
export type SortKey = Metric | "engagementRate";

export interface PostFilter {
  platforms?: string[];
  accountIds?: number[];
  topics?: string[];
  formats?: string[];
  from?: string;
  to?: string;
}

export interface PostRow {
  postId: number;
  platform: string;
  account: string;
  accountId: number;
  url: string;
  publishedAt: string | null;
  format: string;
  topics: string[];
  text: string;
  views: number | null;
  impressions: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  engagementRate: number | null;
}

export const ENGAGEMENT_RATE_DEFINITION =
  "Engagement rate = (likes + comments + shares + saves) ÷ views (or impressions when views aren't shown). Missing counts are treated as 0; posts with neither views nor impressions have no rate.";

export function engagementRate(r: Pick<PostRow, Metric>): number | null {
  const denom = r.views ?? r.impressions;
  if (!denom) return null;
  return ((r.likes ?? 0) + (r.comments ?? 0) + (r.shares ?? 0) + (r.saves ?? 0)) / denom;
}

const endOfDay = (s: string) => Date.parse(s) + (s.length <= 10 ? 86_399_999 : 0);

function loadPosts(db: Db, f: PostFilter): PostRow[] {
  const where = ["p.user_id = 'local'"];
  const args: unknown[] = [];
  if (f.platforms?.length) where.push(`a.platform in (${f.platforms.map(() => "?").join(",")})`), args.push(...f.platforms);
  if (f.accountIds?.length) where.push(`a.id in (${f.accountIds.map(() => "?").join(",")})`), args.push(...f.accountIds);
  if (f.formats?.length) where.push(`p.format in (${f.formats.map(() => "?").join(",")})`), args.push(...f.formats);
  if (f.from) where.push("p.published_at >= ?"), args.push(Date.parse(f.from));
  if (f.to) where.push("p.published_at <= ?"), args.push(endOfDay(f.to));
  const rows = db
    .prepare(
      `with latest as (
         select *, row_number() over (partition by post_id order by captured_at desc, id desc) rn from post_metric_snapshots
       )
       select p.id, p.url, p.format, p.text, p.published_at, a.platform, a.handle, a.id account_id,
         m.views, m.impressions, m.likes, m.comments, m.shares, m.saves
       from posts p join accounts a on a.id = p.account_id
       left join latest m on m.post_id = p.id and m.rn = 1
       where ${where.join(" and ")}`,
    )
    .all(...args) as any[];
  const topicRows = db.prepare("select pt.post_id, t.name from post_topics pt join topics t on t.id = pt.topic_id where t.status = 'active'").all() as any[];
  const topics = new Map<number, string[]>();
  for (const t of topicRows) topics.set(t.post_id, [...(topics.get(t.post_id) ?? []), t.name]);
  const wanted = f.topics?.map((t) => t.toLowerCase());
  return rows
    .map((r) => {
      const row: PostRow = {
        postId: r.id,
        platform: r.platform,
        account: r.handle,
        accountId: r.account_id,
        url: r.url,
        publishedAt: r.published_at ? new Date(r.published_at).toISOString().slice(0, 10) : null,
        format: r.format,
        topics: (topics.get(r.id) ?? []).sort(),
        text: (r.text ?? "").slice(0, 200),
        views: r.views,
        impressions: r.impressions,
        likes: r.likes,
        comments: r.comments,
        shares: r.shares,
        saves: r.saves,
        engagementRate: null,
      };
      row.engagementRate = engagementRate(row);
      return row;
    })
    .filter((r) => !wanted?.length || r.topics.some((t) => wanted.includes(t.toLowerCase())));
}

const valueOf = (r: PostRow, k: SortKey) => r[k];

export function queryPosts(db: Db, f: PostFilter & { sortBy: SortKey; limit: number }): PostRow[] {
  return loadPosts(db, f)
    .sort((a, b) => {
      const x = valueOf(a, f.sortBy);
      const y = valueOf(b, f.sortBy);
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return y - x;
    })
    .slice(0, Math.min(Math.max(f.limit, 1), 100));
}

const isoWeek = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - dow);
  return `week of ${d.toISOString().slice(0, 10)}`;
};

export interface Segment {
  segment: string;
  posts: number;
  withMetric: number;
  total: number;
  median: number | null;
  mean: number | null;
}

export function segmentPosts(db: Db, opts: { by: "topic" | "platform" | "account" | "format" | "week"; filters: PostFilter; metric: SortKey }): Segment[] {
  const groups = new Map<string, PostRow[]>();
  const add = (k: string, r: PostRow) => groups.set(k, [...(groups.get(k) ?? []), r]);
  for (const r of loadPosts(db, opts.filters)) {
    if (opts.by === "topic") (r.topics.length ? r.topics : ["(no topic)"]).forEach((t) => add(t, r));
    else if (opts.by === "platform") add(r.platform, r);
    else if (opts.by === "account") add(`${r.platform} · ${r.account}`, r);
    else if (opts.by === "format") add(r.format, r);
    else add(r.publishedAt ? isoWeek(r.publishedAt) : "(no date)", r);
  }
  return [...groups.entries()]
    .map(([segment, rows]) => {
      const vals = rows.map((r) => valueOf(r, opts.metric)).filter((v): v is number => v != null).sort((a, b) => a - b);
      const total = vals.reduce((s, v) => s + v, 0);
      const mid = Math.floor(vals.length / 2);
      const median = vals.length ? (vals.length % 2 ? vals[mid] : (vals[mid - 1] + vals[mid]) / 2) : null;
      return { segment, posts: rows.length, withMetric: vals.length, total, median, mean: vals.length ? total / vals.length : null };
    })
    .sort((a, b) => (b.mean ?? -1) - (a.mean ?? -1));
}

export interface AccountSummaryRow {
  accountId: number;
  platform: string;
  account: string;
  kind: string;
  followers: number | null;
  followersChange: number | null;
  sinceLastCollect: number | null;
  reach: number | null;
  impressions: number | null;
  profileViews: number | null;
  collectedAt: string | null;
}

export function accountSummary(db: Db, opts: { accountIds?: number[]; to?: string }): AccountSummaryRow[] {
  const to = opts.to ? endOfDay(opts.to) : Date.now() + 1;
  const accounts = db.prepare("select * from accounts where user_id = 'local' order by platform, id").all() as any[];
  const snaps = db.prepare("select * from account_snapshots where account_id = ? and captured_at <= ? order by captured_at desc, id desc limit 2");
  return accounts
    .filter((a) => !opts.accountIds?.length || opts.accountIds.includes(a.id))
    .map((a) => {
      const [latest, prev] = snaps.all(a.id, to) as any[];
      return {
        accountId: a.id,
        platform: a.platform,
        account: a.handle,
        kind: a.kind,
        followers: latest?.followers ?? null,
        followersChange: latest?.followers_change ?? null,
        sinceLastCollect: latest?.followers != null && prev?.followers != null ? latest.followers - prev.followers : null,
        reach: latest?.reach ?? null,
        impressions: latest?.impressions ?? null,
        profileViews: latest?.profile_views ?? null,
        collectedAt: latest ? new Date(latest.captured_at).toISOString() : null,
      };
    });
}

const filterProps = {
  platforms: { type: "array", items: { type: "string" }, description: "instagram, tiktok, rednote, linkedin, x" },
  accountIds: { type: "array", items: { type: "number" } },
  topics: { type: "array", items: { type: "string" } },
  formats: { type: "array", items: { type: "string" } },
  from: { type: "string", description: "YYYY-MM-DD, by publish date" },
  to: { type: "string", description: "YYYY-MM-DD, by publish date" },
};
const sortEnum = [...METRICS, "engagementRate"];

export const queryToolSpecs: ToolSpec[] = [
  {
    name: "query_posts",
    description: "List posts with their latest numbers, filtered and sorted. Returns at most `limit` rows (max 100).",
    parameters: { type: "object", properties: { ...filterProps, sortBy: { type: "string", enum: sortEnum }, limit: { type: "number" } }, required: ["sortBy", "limit"] },
  },
  {
    name: "segment_posts",
    description: "Group posts by topic, platform, account, format or week and get count, total, median and mean of one metric.",
    parameters: {
      type: "object",
      properties: {
        by: { type: "string", enum: ["topic", "platform", "account", "format", "week"] },
        filters: { type: "object", properties: filterProps },
        metric: { type: "string", enum: sortEnum },
      },
      required: ["by", "metric"],
    },
  },
  {
    name: "account_summary",
    description: "Followers and account totals per account, with the change since the previous collection.",
    parameters: { type: "object", properties: { accountIds: { type: "array", items: { type: "number" } }, to: { type: "string" } } },
  },
];

export function runQueryTool(db: Db, name: string, args: any): unknown {
  if (name === "query_posts") return queryPosts(db, { ...args, sortBy: sortEnum.includes(args?.sortBy) ? args.sortBy : "likes", limit: Number(args?.limit) || 10 });
  if (name === "segment_posts") return segmentPosts(db, { by: args?.by ?? "topic", filters: args?.filters ?? {}, metric: sortEnum.includes(args?.metric) ? args.metric : "likes" });
  if (name === "account_summary") return accountSummary(db, args ?? {});
  throw new Error(`Unknown query tool ${name}`);
}
