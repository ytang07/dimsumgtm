import type { DiscoveredAccount } from "./define";
import { defineConnector } from "./define";
import { linkedinIdentities, linkedinPublisher } from "./publishers/linkedin";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

export const linkedin = defineConnector({
  id: "linkedin",
  name: "LinkedIn",
  kind: "site",
  domains: ["linkedin.com"],
  modes: ["browser", "desktop"],
  defaultMode: "browser",
  auth: {
    loginUrl: "https://www.linkedin.com/login",
    homeUrl: "https://www.linkedin.com/feed/",
    accountKind: "personal",
    async checkSignedIn(page) {
      return { signedIn: await hasCookie(page, "https://www.linkedin.com", ["li_at"]) };
    },
    // The personal profile, plus every company page with an admin link the user can see.
    async listAccounts(page) {
      const found: DiscoveredAccount[] = [];
      await page.goto("https://www.linkedin.com/in/me/", { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      const vanity = /\/in\/([^/?#]+)/.exec(page.url())?.[1];
      const name = await page.evaluate(() => document.querySelector("h1")?.textContent?.trim() ?? null).catch(() => null);
      if (vanity && vanity !== "me") found.push({ externalId: vanity, handle: name ?? vanity, kind: "personal" });
      await page.goto("https://www.linkedin.com/feed/", { waitUntil: "domcontentloaded", timeout: 30_000 });
      await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
      const pages = await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('a[href*="/company/"][href*="/admin"]')).map((a) => ({
            id: /\/company\/([^/]+)\/admin/.exec(a.getAttribute("href") ?? "")?.[1] ?? "",
            name: (a.textContent ?? "").replace(/\s+/g, " ").trim(),
          })),
        )
        .catch(() => [] as { id: string; name: string }[]);
      const seen = new Set<string>();
      for (const p of pages) {
        if (!p.id || seen.has(p.id)) continue;
        seen.add(p.id);
        found.push({ externalId: p.id, handle: p.name || `Page ${p.id}`, kind: "company_page" });
      }
      // Pages the member can post as. Added with collection off; they're for posting until the user opts in.
      const names = await linkedinIdentities(page).catch(() => [] as string[]);
      // The first "Post as" row is the member's own name: use it for the profile's handle.
      const me = found.find((f) => f.kind === "personal");
      if (me && names[0]) me.handle = names[0];
      const known = new Set(found.map((f) => f.handle.toLowerCase()));
      for (const name of names.slice(1)) {
        if (known.has(name.toLowerCase())) continue;
        known.add(name.toLowerCase());
        found.push({ externalId: `name:${name}`, handle: name, kind: "company_page", collect: false });
      }
      await page.getByRole("button", { name: /^dismiss$/i }).first().click({ timeout: 3_000 }).catch(() => {});
      await page.getByRole("button", { name: /^discard$/i }).first().click({ timeout: 2_000 }).catch(() => {});
      return found;
    },
  },
  limits: readLimits,
  publisher: linkedinPublisher(),
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: (a) =>
        a.kind === "company_page"
          ? [`https://www.linkedin.com/company/${a.externalId}/admin/analytics/updates/`, `https://www.linkedin.com/company/${a.externalId}/admin/analytics/followers/`]
          : ["https://www.linkedin.com/analytics/creator/content/", `https://www.linkedin.com/in/${a.externalId}/recent-activity/all/`],
      playbook: `Branch on the account type in the first line of your instructions.

Personal profile:
1. Open the creator analytics page (analytics/creator/content). Read the post impressions and engagement totals for the period shown (choose "Past 28 days" if offered; windowDays 28), plus the follower count from the audience tab (analytics/creator/audience). Record the account item; impressions there are account impressions. Profile views are on the profile's analytics section if shown.
2. Open the recent activity page (in/<id>/recent-activity/all/) to see your posts. For each of your own posts (not reposts of others), open "View analytics" or the post itself to read impressions, reactions (likes), comments, reposts (shares), and the text and date. The externalId is the activity id in the post URL (urn:li:activity:<id>).

Company page:
1. Open the page's admin analytics: "updates" (posts) and "followers". Read total followers and the period totals (impressions, reactions, comments, reposts) for the period shown; record the account item with windowDays.
2. The updates table lists each post with impressions, reactions, comments, reposts and click-through. Record one post item per row; use the post's link for url and the activity id for externalId.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});
