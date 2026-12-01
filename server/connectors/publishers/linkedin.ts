import type { Locator, Page } from "playwright-core";
import { PostAbort, type Publisher } from "../define";
import { absolute, checkCaption, CONFIRM_MS, normalize, typeText, settle, UPLOAD_MS, VIDEO_MS, waitForCount, type PosterOptions } from "./common";

async function openComposer(page: Page, base: string, query = "") {
  await page.goto(`${base}/feed/${query}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  await settle(page, 2000);
  await page.getByRole("button", { name: /start a post/i }).first().click({ timeout: 15_000 });
  const box = page.getByRole("textbox").first();
  await box.waitFor({ timeout: 20_000 }).catch(() => {
    throw new PostAbort("LinkedIn's composer didn't open.");
  });
  return box;
}

// The author control is the button just before the "Post to …" visibility button.
async function authorButton(page: Page): Promise<Locator> {
  // The author row is drawn after the editor.
  await page.getByRole("button", { name: /^post to /i }).first().waitFor({ timeout: 20_000 }).catch(() => {});
  const names = await page.getByRole("button").evaluateAll((bs) => bs.map((b) => (b.getAttribute("aria-label") || (b as HTMLElement).innerText || "").trim()));
  const vis = names.findIndex((n) => /^post to /i.test(n));
  if (vis < 1) throw new PostAbort("Couldn't find who the post is from in LinkedIn's composer.");
  return page.getByRole("button").nth(vis - 1);
}

interface Row {
  name: string;
  radio: Locator;
}

async function postAsRows(page: Page): Promise<Row[]> {
  await (await authorButton(page)).click();
  const heading = page.getByText("Post as", { exact: true }).first();
  await heading.waitFor({ timeout: 10_000 });
  // Only radios inside the "Post as" menu (the feed has other radios, e.g. ad surveys).
  const found = await page.evaluate(() => {
    const head = [...document.querySelectorAll("p, span, h2, h3, div")].find((e) => e.childElementCount === 0 && e.textContent?.trim() === "Post as");
    let box: Element | null = head ?? null;
    while (box && !box.querySelector('input[type="radio"]')) box = box.parentElement;
    if (!box) return [];
    return [...box.querySelectorAll('input[type="radio"]')].map((r, i) => {
      const mark = `ah-postas-${i}`;
      r.setAttribute("data-ah-postas", mark);
      let el: Element | null = r;
      let name = "";
      for (let k = 0; k < 6 && el && !name; k++) {
        el = el.parentElement;
        const p = el?.querySelector("p");
        if (p && p.textContent?.trim() !== "Post as") name = p.textContent!.trim();
      }
      return { name, mark };
    });
  });
  const rows: Row[] = found.filter((f) => f.name).map((f) => ({ name: f.name, radio: page.locator(`[data-ah-postas="${f.mark}"]`) }));
  return rows;
}

// Names the signed-in member can post as: their profile first, then each page they manage.
export async function linkedinIdentities(page: Page, base = ""): Promise<string[]> {
  if (base) await openComposer(page, base);
  else await page.getByRole("button", { name: /start a post/i }).first().click({ timeout: 15_000 });
  const rows = await postAsRows(page);
  return rows.map((r) => r.name);
}

export function linkedinPublisher(opts: PosterOptions = {}): Publisher {
  const base = opts.base ?? "https://www.linkedin.com";
  return {
    async publish(ctx) {
      const { page, account } = ctx;
      const box = await openComposer(page, base, opts.query);

      // Pick the identity: the profile is always the first row; a page is matched by its name.
      const rows = await postAsRows(page);
      const want = account.kind === "company_page" ? rows.find((r, i) => i > 0 && normalize(r.name).toLowerCase() === normalize(account.handle).toLowerCase()) : rows[0];
      if (!want) throw new PostAbort(`Can't post as ${account.handle}: it isn't in LinkedIn's "Post as" list.`);
      // The profile row must be the approved person (handles may be a name or a vanity id like "yujiantang").
      const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      if (account.kind !== "company_page" && key(want.name) !== key(account.handle)) {
        throw new PostAbort(`LinkedIn is signed in as ${want.name}, not ${account.handle}.`);
      }
      if (!(await want.radio.isChecked())) await want.radio.check({ force: true });
      await page.waitForTimeout(800);
      if (await page.getByText("Post as", { exact: true }).first().isVisible().catch(() => false)) await page.keyboard.press("Escape");
      const shownAuthor = normalize(await (await authorButton(page)).innerText());
      if (shownAuthor !== normalize(want.name)) throw new PostAbort(`LinkedIn shows the post coming from "${shownAuthor}", not "${want.name}".`);

      if (ctx.media.length) {
        const video = ctx.media.some((m) => m.kind === "video");
        const chooser = page.waitForEvent("filechooser", { timeout: 15_000 });
        await page.getByRole("button", { name: /^(media|add media)$/i }).first().click();
        await (await chooser).setFiles(ctx.media.map((m) => m.path));
        // The image editor shows "1 of N": N must be every approved image.
        if (!video) {
          const counter = page.getByText(/^\s*1 of \d+\s*$/).first();
          const text = await counter.waitFor({ timeout: ctx.media.length === 1 ? 10_000 : UPLOAD_MS }).then(() => counter.innerText(), () => "");
          const n = Number(/of (\d+)/.exec(text)?.[1] ?? (ctx.media.length === 1 ? 1 : 0));
          if (n !== ctx.media.length) throw new PostAbort(`Expected ${ctx.media.length} images in LinkedIn's editor, it shows ${n}.`);
        }
        const next = page.getByRole("button", { name: /^next$/i }).first();
        await next.waitFor({ timeout: video ? VIDEO_MS : 15_000 }).then(() => next.click(), () => {});
        const shown = await waitForCount(() => page.locator('img[src^="blob:"], video[src^="blob:"]').count(), 1, video ? VIDEO_MS : UPLOAD_MS);
        if (shown < 1) throw new PostAbort("LinkedIn didn't show the uploaded media.");
      }

      await typeText(page, box, ctx.caption, opts.pace);
      await checkCaption(box, ctx.caption);

      const post = page.getByRole("button", { name: "Post", exact: true }).first();
      const ready = Date.now() + (ctx.media.some((m) => m.kind === "video") ? VIDEO_MS : UPLOAD_MS);
      while (await post.isDisabled()) {
        if (Date.now() > ready) throw new PostAbort("LinkedIn's Post button stayed disabled.");
        await page.waitForTimeout(500);
      }

      await ctx.shoot("before");
      ctx.submitting();
      await post.click();
      // No confirmation means we can't tell: throw so the post is marked unsure, never retried.
      await page.getByText(/post successful|view post/i).first().waitFor({ timeout: opts.confirmMs ?? CONFIRM_MS }).catch(() => {
        throw new Error("LinkedIn didn't confirm the post.");
      });
      const link = page.getByRole("link", { name: /view post/i }).first();
      const href = await link.waitFor({ timeout: 3_000 }).then(() => link.getAttribute("href"), () => null);
      await ctx.shoot("after");
      return href ? { url: absolute(href, page) } : {};
    },
  };
}
