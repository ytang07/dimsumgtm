import type { Page } from "playwright-core";
import { parseCount } from "./analytics";
import { defineConnector, type CapabilityCtx } from "./define";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

const LABELS = { Views: "views", Likes: "likes", Comments: "comments", Saves: "saves", Shares: "shares" } as const;

// The insights page lists each label followed by its number ("Views", "142").
export function parseInsights(text: string): Partial<Record<(typeof LABELS)[keyof typeof LABELS], string>> {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const out: Partial<Record<string, string>> = {};
  for (const [label, key] of Object.entries(LABELS)) {
    const i = lines.indexOf(label);
    if (i < 0) continue;
    const value = lines.slice(i + 1).find((l) => parseCount(l) !== null);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// og:title reads `<name> on Instagram: "<caption>"`.
export function captionFromOgTitle(title: string | null | undefined): string | undefined {
  const m = /on Instagram: "([\s\S]*)"\s*$/.exec(title ?? "");
  return m?.[1].trim() || undefined;
}

const POST_LINK = /\/(p|reel)\/([\w-]+)\/?/;

async function gridLinks(page: Page): Promise<{ id: string; reel: boolean }[]> {
  const hrefs = await page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
  const seen = new Set<string>();
  const out: { id: string; reel: boolean }[] = [];
  for (const h of hrefs) {
    const m = POST_LINK.exec(h);
    if (m && !seen.has(m[2])) {
      seen.add(m[2]);
      out.push({ id: m[2], reel: m[1] === "reel" });
    }
  }
  return out;
}

const MAX_POSTS = 200;
const OLD_IN_A_ROW = 3; // pinned posts can be older than the ones after them

// Reads the profile, then each post and its insights page, newest first, until posts are older than the cutoff.
export async function instagramRun(ctx: CapabilityCtx, base = "https://www.instagram.com"): Promise<unknown[]> {
  const { page, account } = ctx;
  const handle = account.handle.replace(/^@/, "");
  if (handle === "me") throw new Error("Profile handle unknown; press Check on the Connectors page");
  const cutoff = Math.min(ctx.since.getTime(), ctx.refreshSince.getTime());

  const profileUrl = `${base}/${handle}/`;
  await page.goto(profileUrl, { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
  const profileText = await page.locator("body").innerText();
  const followers = /([\d.,]+[KkMm]?)\s+followers/.exec(profileText)?.[1];
  const records: unknown[] = [{ type: "account", sourceUrl: page.url(), ...(followers && { followers }) }];

  const postPage = await page.context().newPage();
  let incomplete: string | undefined;
  try {
    const done = new Set<string>();
    let old = 0;
    let stalled = 0;
    while (old < OLD_IN_A_ROW && done.size < MAX_POSTS && stalled < 2) {
     try {
      const next = (await gridLinks(page)).filter((l) => !done.has(l.id));
      if (!next.length) {
        await page.mouse.wheel(0, 4000);
        await page.waitForTimeout(1500);
        stalled++;
        continue;
      }
      stalled = 0;
      for (const link of next) {
        if (old >= OLD_IN_A_ROW || done.size >= MAX_POSTS) break;
        done.add(link.id);
        await ctx.pace();
        await postPage.goto(`${base}/p/${link.id}/`, { waitUntil: "domcontentloaded" });
        await postPage.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
        const publishedAt = await postPage.locator("time[datetime]").first().getAttribute("datetime", { timeout: 5_000 }).catch(() => null);
        if (publishedAt && Date.parse(publishedAt) < cutoff) {
          old++;
          continue;
        }
        old = 0;
        const ogTitle = await postPage.locator('meta[property="og:title"]').first().getAttribute("content", { timeout: 2_000 }).catch(() => null);
        const text = captionFromOgTitle(ogTitle);
        const carousel = !link.reel && (await postPage.locator('button[aria-label="Next"]').count()) > 0;
        const postText = await postPage.locator("body").innerText();
        const likes = /([\d.,]+[KkMm]?)\s+likes?\b/.exec(postText)?.[1];
        let sourceUrl = postPage.url();
        let counts: ReturnType<typeof parseInsights> = likes ? { likes } : {};
        const insights = postPage.getByRole("button", { name: /view insights/i }).first();
        if (await insights.count()) {
          await insights.click();
          await postPage.waitForURL(/\/insights\/media\//, { timeout: 15_000 });
          await postPage.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
          await postPage.getByText("Views", { exact: true }).first().waitFor({ timeout: 10_000 }).catch(() => {});
          counts = { ...counts, ...parseInsights(await postPage.locator("body").innerText()) };
          sourceUrl = postPage.url();
        }
        if ((records.length) % 10 === 0) ctx.log?.(`Read ${records.length} posts so far (latest ${publishedAt?.slice(0, 10) ?? "undated"}).`);
        records.push({
          type: "post",
          sourceUrl,
          url: `https://www.instagram.com/p/${link.id}/`,
          externalId: link.id,
          ...(publishedAt && { publishedAt }),
          format: link.reel ? "reel" : carousel ? "carousel" : "image",
          ...(text && { text }),
          ...counts,
        });
      }
      if (old < OLD_IN_A_ROW) {
        await page.mouse.wheel(0, 4000);
        await page.waitForTimeout(1500);
      }
     } catch (err) {
        // Keep what was read; the caller marks the run incomplete so the next one covers the rest.
        const msg = (err as Error).message;
        incomplete = /closed/i.test(msg) ? "The agent's Chrome window was closed during the run" : `Stopped partway: ${msg.split("\n")[0]}`;
        break;
      }
    }
  } finally {
    await postPage.close().catch(() => {});
  }
  if (records.length === 1) throw new Error(incomplete ?? "No posts found on the profile grid");
  return incomplete ? Object.assign(records, { incomplete }) : records;
}

export const instagram = defineConnector({
  id: "instagram",
  name: "Instagram",
  kind: "site",
  domains: ["instagram.com"],
  modes: ["browser", "desktop"],
  defaultMode: "browser",
  auth: {
    loginUrl: "https://www.instagram.com/accounts/login/",
    homeUrl: "https://www.instagram.com/",
    accountKind: "creator",
    async checkSignedIn(page) {
      const signedIn = await hasCookie(page, "https://www.instagram.com", ["sessionid"]);
      if (!signedIn) return { signedIn };
      const handle = await page
        .evaluate(() => {
          const img = document.querySelector('img[alt$="profile picture"]');
          const alt = img?.getAttribute("alt") ?? "";
          return alt.replace(/'s profile picture$/, "") || null;
        })
        .catch(() => null);
      return { signedIn, handle: handle ?? undefined };
    },
  },
  limits: readLimits,
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: (a) => (a.handle === "me" ? ["https://www.instagram.com/"] : [`https://www.instagram.com/${a.handle.replace(/^@/, "")}/`]),
      playbook: `This is a creator account, so every post has an insights page. If you start on the home page, open your own profile from the Profile link in the navigation first.
1. On the profile page, record the account item with the follower count.
2. Note the post links in the profile grid (/p/<id>/ or /<handle>/reel/<id>/). The <id> is the post's externalId. Scroll the grid to load older posts when you need them.
3. For each post, newest first: navigate straight to https://www.instagram.com/p/<id>/ (works for reels too). Read the caption, the date (read_page shows the exact date in brackets next to "3 hours ago"), likes and comments.
4. Click "View insights". The insights page lists Views, Likes, Comments, Saves and Shares. Record this post right away, with sourceUrl set to the insights page, url https://www.instagram.com/p/<id>/, externalId <id>, publishedAt from step 3, text, and format ("reel" for reels, "carousel" for multi-image posts, otherwise "image").
5. Navigate to the next post's /p/<id>/ URL. Don't go back through the profile, and don't reopen a post you've already recorded.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      run: (ctx) => instagramRun(ctx),
      allowTypeInto: [],
    },
  },
});
