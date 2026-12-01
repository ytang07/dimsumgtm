import { captionFromOgTitle } from "../instagram-caption";
import { PostAbort, type Publisher } from "../define";
import { checkCaption, CONFIRM_MS, typeText, sameText, settle, UPLOAD_MS, VIDEO_MS, type PosterOptions } from "./common";

const POST_LINK = /\/(?:p|reel)\/([\w-]+)\/?/;

export function instagramPublisher(opts: PosterOptions = {}): Publisher {
  const base = opts.base ?? "https://www.instagram.com";
  return {
    async publish(ctx) {
      const { page, account } = ctx;
      const handle = account.handle.replace(/^@/, "");
      const video = ctx.media.some((m) => m.kind === "video");
      if (!ctx.media.length) throw new PostAbort("Instagram needs at least one image or video.");

      await page.goto(`${base}/${opts.query ?? ""}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await settle(page);
      await page.locator('svg[aria-label="New post"]').first().locator("xpath=ancestor::a[1] | ancestor::*[@role='link'][1]").first().click({ timeout: 15_000 });
      // A small menu (Post / Live / Ad) may come first.
      const menuPost = page.getByText(/^Post$/).first();
      await menuPost.waitFor({ timeout: 3_000 }).then(() => menuPost.click(), () => {});

      const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
      await page.getByRole("button", { name: /select from computer/i }).first().click({ timeout: 15_000 });
      await (await chooser).setFiles(ctx.media.map((m) => m.path));
      const ok = page.getByRole("button", { name: /^ok$/i }).first();
      await ok.waitFor({ timeout: 3_000 }).then(() => ok.click(), () => {});

      // Crop → Next, Edit → Next.
      for (let i = 0; i < 2; i++) {
        const next = page.getByRole("button", { name: "Next", exact: true }).first();
        await next.waitFor({ timeout: video ? VIDEO_MS : UPLOAD_MS });
        await next.click();
        await page.waitForTimeout(1200);
      }

      const box = page.getByRole("textbox", { name: /caption/i }).first();
      await box.waitFor({ timeout: 20_000 }).catch(() => {
        throw new PostAbort("Instagram's caption box didn't appear.");
      });

      // Read back what Instagram will post: the account and the number of items (one dot per item).
      const shown = await page.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].filter((e) => e.getBoundingClientRect().width > 50).at(-1) ?? document.body;
        const names = [...d.querySelectorAll("span")].filter((s) => s.childElementCount === 0).map((s) => s.textContent?.trim() ?? "");
        const dots = [...d.querySelectorAll("div")].filter((e) => {
          const r = e.getBoundingClientRect();
          return e.childElementCount === 0 && r.width > 2 && r.width <= 8 && r.height > 2 && r.height <= 8;
        }).length;
        return { names, dots };
      });
      if (!shown.names.some((n) => n.toLowerCase() === handle.toLowerCase())) {
        const other = shown.names.find((n) => /^[a-z0-9._]{2,30}$/.test(n)) ?? "another account";
        throw new PostAbort(`Instagram's composer shows ${other}, not ${handle}.`);
      }
      const items = Math.max(shown.dots, 1);
      if (items !== ctx.media.length) throw new PostAbort(`Expected ${ctx.media.length} items in the post, Instagram shows ${items}.`);

      await typeText(page, box, ctx.caption, opts.pace);
      await checkCaption(box, ctx.caption);

      const share = page.getByRole("button", { name: "Share", exact: true }).first();
      await ctx.shoot("before");
      ctx.submitting();
      await share.click();
      // No confirmation means we can't tell: throw so the post is marked unsure, never retried.
      await page.getByText(/has been shared/i).first().waitFor({ timeout: opts.confirmMs ?? (video ? VIDEO_MS : CONFIRM_MS) }).catch(() => {
        throw new Error("Instagram didn't confirm the post was shared.");
      });
      await ctx.shoot("after");

      // The confirmation has no link: find the post on the profile grid by its caption.
      await page.goto(`${base}/${handle}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await settle(page);
      const ids = (await page.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? "")))
        .map((h) => POST_LINK.exec(h)?.[1])
        .filter((x): x is string => !!x)
        .filter((x, i, all) => all.indexOf(x) === i)
        .slice(0, 4);
      for (const id of ids) {
        await page.goto(`${base}/p/${id}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
        const og = await page.locator('meta[property="og:title"]').first().getAttribute("content", { timeout: 5_000 }).catch(() => null);
        const cap = captionFromOgTitle(og);
        if (cap && sameText(cap, ctx.caption)) return { url: `${base}/p/${id}/` };
      }
      return {};
    },
  };
}
