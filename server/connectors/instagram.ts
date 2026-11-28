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
      playbook: `This is a creator account, so every post has an insights page. If you start on the home page, open your own profile from the Profile link in the navigation first.
1. On the profile page, record the account item with the follower count.
2. Note the post links in the profile grid (/p/<id>/ or /<handle>/reel/<id>/). The <id> is the post's externalId. Scroll the grid to load older posts when you need them.
3. For each post, newest first: navigate straight to https://www.instagram.com/p/<id>/ (works for reels too). Read the caption, the date (read_page shows the exact date in brackets next to "3 hours ago"), likes and comments.
4. Click "View insights". The insights page lists Views, Likes, Comments, Saves and Shares. Record this post right away, with sourceUrl set to the insights page, url https://www.instagram.com/p/<id>/, externalId <id>, publishedAt from step 3, text, and format ("reel" for reels, "carousel" for multi-image posts, otherwise "image").
5. Navigate to the next post's /p/<id>/ URL. Don't go back through the profile, and don't reopen a post you've already recorded.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});
