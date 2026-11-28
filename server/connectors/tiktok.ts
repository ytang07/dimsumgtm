import { defineConnector } from "./define";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

export const tiktok = defineConnector({
  id: "tiktok",
  name: "TikTok",
  kind: "site",
  domains: ["tiktok.com"],
  modes: ["browser", "desktop"],
  defaultMode: "browser",
  auth: {
    loginUrl: "https://www.tiktok.com/login",
    homeUrl: "https://www.tiktok.com/tiktokstudio",
    accountKind: "creator",
    async checkSignedIn(page) {
      const signedIn = await hasCookie(page, "https://www.tiktok.com", ["sessionid", "sessionid_ss"]);
      if (!signedIn) return { signedIn };
      const handle = await page
        .evaluate(() => {
          const a = Array.from(document.querySelectorAll('a[href*="/@"]')).map((x) => x.getAttribute("href") ?? "");
          const m = a.map((h) => /\/@([\w.]+)/.exec(h)?.[1]).find(Boolean);
          return m ?? null;
        })
        .catch(() => null);
      return { signedIn, handle: handle ?? undefined };
    },
  },
  limits: readLimits,
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: () => ["https://www.tiktok.com/tiktokstudio/analytics", "https://www.tiktok.com/tiktokstudio/content"],
      playbook: `Use TikTok Studio.
1. Open the analytics overview (tiktokstudio/analytics). Read total followers and the overview totals (post views, profile views) for the period shown; pick "Last 28 days" if there's a choice and record the account item with windowDays 28.
2. Open the content list (tiktokstudio/content). Each row shows a post's caption, date, views, likes and comments. The externalId is the video id from the post's link (/video/<id>).
3. For more detail (shares, saves), open a post's analytics page from the list, read it, then go back.
4. Scroll the content list to load older posts. All posts are format "video" unless they're photo posts ("carousel").
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});
