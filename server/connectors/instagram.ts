import { defineConnector } from "./define";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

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
      playbook: `This is a creator account, so insights are available. If you start on the home page, open your own profile from the Profile link in the navigation first.
1. On the profile page, read the follower count and record the account item. If a "Professional dashboard" link is shown, open it and add any account totals it shows for the last 30 days (reach, profile visits) with windowDays 30.
2. Open posts from the profile grid one at a time (links to /p/<id>/ or /reel/<id>/). The externalId is the <id> in the URL.
3. On each post, read the caption, date, likes and comments. Click "View insights" if it's there and read reach/views, shares and saves. Reels are format "reel"; multi-image posts are "carousel".
4. Go back to the profile and continue with the next post. Scroll the grid to load older posts.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});
