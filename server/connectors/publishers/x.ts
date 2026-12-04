import { PostAbort, type Publisher } from "../define";
import { absolute, checkCaption, CONFIRM_MS, typeText, settle, UPLOAD_MS, VIDEO_MS, waitForCount, type PosterOptions } from "./common";

const SEL = {
  box: '[data-testid="tweetTextarea_0"]',
  file: 'input[data-testid="fileInput"]',
  post: '[data-testid="tweetButton"]',
  toastLink: '[data-testid="toast"] a[href*="/status/"]',
};

export function xPublisher(opts: PosterOptions = {}): Publisher {
  const base = opts.base ?? "https://x.com";
  return {
    async publish(ctx) {
      const { page } = ctx;
      await page.goto(`${base}/compose/post${opts.query ?? ""}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
      await settle(page);
      // Only post as the approved account: X lets one browser switch between accounts.
      const profile = await page.locator('a[data-testid="AppTabBar_Profile_Link"]').first().getAttribute("href", { timeout: 15_000 }).catch(() => null);
      const signedInAs = profile?.replace(/^\//, "").split(/[/?#]/)[0].toLowerCase();
      const want = ctx.account.handle.replace(/^@/, "").toLowerCase();
      if (!signedInAs) throw new PostAbort("Couldn't tell which X account is signed in.");
      if (signedInAs !== want) throw new PostAbort(`X is signed in as @${signedInAs}, not @${want}.`);

      const box = page.locator(SEL.box).first();
      await box.waitFor({ timeout: 20_000 }).catch(() => {
        throw new PostAbort("X's composer didn't open.");
      });

      if (ctx.media.length) {
        const video = ctx.media.some((m) => m.kind === "video" || m.mime === "image/gif");
        await page.locator(SEL.file).first().setInputFiles(ctx.media.map((m) => m.path));
        const found = await waitForCount(async () => {
          const els = await page.locator('[data-testid="attachments"] [data-testid="attachment"]').count();
          return els || (await page.locator('[data-testid="attachments"] img, [data-testid="attachments"] video').count());
        }, ctx.media.length, video ? VIDEO_MS : UPLOAD_MS);
        if (found !== ctx.media.length) throw new PostAbort(`Expected ${ctx.media.length} images in the composer, found ${found}.`);
      }

      await typeText(page, box, ctx.caption, opts.pace);
      await checkCaption(box, ctx.caption);

      const post = page.locator(SEL.post).first();
      const ready = Date.now() + (ctx.media.some((m) => m.kind === "video" || m.mime === "image/gif") ? VIDEO_MS : UPLOAD_MS);
      while ((await post.getAttribute("aria-disabled")) === "true" || (await post.isDisabled())) {
        if (Date.now() > ready) throw new PostAbort("X's Post button stayed disabled.");
        await page.waitForTimeout(500);
      }

      // Only the composer's lists and popups owned by this textbox belong to its
      // autocomplete. ARIA links also cover popups portaled outside the dialog.
      const dropdownSelector = '[role="listbox"], [data-testid="typeaheadDropdown"]';
      const composer = box.locator('xpath=ancestor::*[@role="dialog"][1]');
      let suggestions = composer.locator(dropdownSelector);
      const popupIds = await box.evaluate((el) =>
        [el.getAttribute("aria-controls"), el.getAttribute("aria-owns")]
          .flatMap((value) => (value ?? "").split(/\s+/)).filter(Boolean).map((id) => CSS.escape(id)),
      );
      for (const id of popupIds) {
        const popup = page.locator(`#${id}`);
        suggestions = suggestions.or(popup.and(page.locator(dropdownSelector))).or(popup.locator(dropdownSelector));
      }
      // Focus without clicking or typing dismisses autocomplete through blur, even if
      // it disappears in the meantime. Escape could close the entire composer then.
      await post.focus();
      for (const dropdown of await suggestions.all()) {
        await dropdown.waitFor({ state: "hidden", timeout: 3_000 }).catch(() => {
          throw new PostAbort("X's hashtag suggestions didn't close. Nothing was posted.");
        });
      }
      await checkCaption(box, ctx.caption);
      await ctx.shoot("before");
      ctx.submitting();
      await post.click();
      // No confirmation means we can't tell: throw so the post is marked unsure, never retried.
      await page.locator('[data-testid="toast"]').first().waitFor({ timeout: opts.confirmMs ?? CONFIRM_MS }).catch(() => {
        throw new Error("X didn't confirm the post was sent.");
      });
      const link = page.locator(SEL.toastLink).first();
      const href = await link.waitFor({ timeout: 3_000 }).then(() => link.getAttribute("href"), () => null);
      await ctx.shoot("after");
      return href ? { url: absolute(href, page) } : {};
    },
  };
}
