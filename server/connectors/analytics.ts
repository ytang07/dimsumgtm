import { z } from "zod";

const MULTIPLIERS: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, 万: 1e4, w: 1e4, 亿: 1e8 };

// Reads counts the way sites display them: "12.4K", "1,234", "1.2万", "3.4亿". Anything else is null.
export function parseCount(s: string | number | null | undefined): number | null {
  if (s === null || s === undefined) return null;
  if (typeof s === "number") return Number.isFinite(s) ? Math.round(s) : null;
  const t = s.trim().replace(/,/g, "").replace(/\s+/g, "");
  const m = /^([+-]?\d+(?:\.\d+)?)([kKmMbB万wW亿])?\+?$/.exec(t);
  if (!m) return null;
  const n = Number(m[1]);
  const mult = m[2] ? MULTIPLIERS[m[2].toLowerCase()] ?? MULTIPLIERS[m[2]] : 1;
  return Math.round(n * mult);
}

const count = z
  .union([z.number(), z.string(), z.null()])
  .optional()
  .transform((v) => (v === undefined ? undefined : parseCount(v)));

export const FORMATS = ["image", "carousel", "video", "text", "article", "reel", "story", "other"] as const;

export const AccountRecord = z.object({
  type: z.literal("account"),
  sourceUrl: z.string().url(),
  followers: count,
  followersChange: count,
  profileViews: count,
  reach: count,
  impressions: count,
  windowDays: z.number().int().positive().optional(),
});

export const PostRecord = z.object({
  type: z.literal("post"),
  sourceUrl: z.string().url(),
  url: z.string().url(),
  externalId: z.string().min(1),
  publishedAt: z.string().optional(),
  format: z.enum(FORMATS).catch("other"),
  text: z.string().optional(),
  views: count,
  impressions: count,
  likes: count,
  comments: count,
  shares: count,
  saves: count,
  extra: z.record(z.string(), z.unknown()).optional(),
});

export const AnalyticsRecord = z.discriminatedUnion("type", [AccountRecord, PostRecord]);
export type AnalyticsRecord = z.infer<typeof AnalyticsRecord>;
export type PostRecordT = z.infer<typeof PostRecord>;
export type AccountRecordT = z.infer<typeof AccountRecord>;
