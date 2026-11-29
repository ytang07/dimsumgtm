import { defineConnector } from "./define";
import { xPublisher } from "./publishers/x";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

export const x = defineConnector({
  id: "x",
  name: "X",
  kind: "site",
  domains: ["x.com", "twitter.com"],
  modes: ["browser", "desktop"],
  defaultMode: "browser",
  auth: {
    loginUrl: "https://x.com/i/flow/login",
    homeUrl: "https://x.com/home",
    accountKind: "personal",
    async checkSignedIn(page) {
      const signedIn = await hasCookie(page, "https://x.com", ["auth_token"]);
      if (!signedIn) return { signedIn };
      const handle = await page
        .evaluate(() => document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute("href")?.replace(/^\//, "") ?? null)
        .catch(() => null);
      return { signedIn, handle: handle ?? undefined };
    },
  },
  limits: readLimits,
  publisher: xPublisher(),
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: (a) => (a.handle === "me" ? ["https://x.com/home"] : [`https://x.com/${a.handle.replace(/^@/, "")}`]),
      playbook: `This is a regular X account with no analytics dashboard, so reach and impressions are not available. Don't look for them and don't set them. If you start on the home timeline, open your own profile from the Profile link first.
1. On the profile page, read the follower count (the "Followers" link in the header) and record the account item with followers only.
2. The profile timeline lists posts. Each post shows its counts as replies, reposts, likes, bookmarks and views (often in the post's aria label, e.g. "12 replies, 3 reposts, 40 likes, 2 bookmarks, 1,234 views"). Map them as: replies → comments, reposts → shares, likes → likes, bookmarks → saves, views → views.
3. Record only the account's own posts, skipping reposts of other people's posts. The externalId is the number in the post's /status/<id> URL. Text-only posts are format "text"; posts with images or video are "image" or "video".
4. Scroll down to load older posts until they're older than the date in your instructions.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});
