import type { Page } from "playwright-core";
import { AnalyticsRecord } from "./analytics";

// Session cookies are the most reliable sign of being signed in; page layouts change far more often.
export async function hasCookie(page: Page, url: string, names: string[]): Promise<boolean> {
  try {
    const cookies = await page.context().cookies(url);
    return cookies.some((c) => names.includes(c.name) && c.value && (c.expires === -1 || c.expires * 1000 > Date.now()));
  } catch {
    return false;
  }
}

export const readLimits = { minDelayMs: 1500, maxPages: 60, maxSteps: 80, maxMinutes: 25 };

export const RECORD_GUIDE = `How to record:
- Call record with items as you go (for example after each page of posts), not all at the end.
- One item {"type":"account", "sourceUrl", "followers", ...} with whatever account totals the site shows, and "windowDays" if those totals cover a set period.
- One item per post: {"type":"post", "sourceUrl", "url", "externalId", "publishedAt", "format", "text", "views", "impressions", "likes", "comments", "shares", "saves"}.
- sourceUrl must be the page where you read the numbers. Copy counts exactly as shown ("12.4K" is fine). Leave out any count the site doesn't show.
- format is one of: image, carousel, video, text, article, reel, story, other.
- Stop going back once posts are older than the date in your instructions, then call finish.`;

export const analyticsOutput = AnalyticsRecord;
