import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostAbort, type PublishCtx } from "../../server/connectors/define";
import { instagramPublisher } from "../../server/connectors/publishers/instagram";
import { startComposerServer } from "../helpers/composer-server";
import { PNG } from "../helpers/media";

let browser: Browser;
let srv: Awaited<ReturnType<typeof startComposerServer>>;
const dir = mkdtempSync(join(tmpdir(), "ah-pub-"));
const img = join(dir, "a.png");
const vid = join(dir, "v.mp4");
writeFileSync(img, PNG);
writeFileSync(vid, Buffer.from("not really a video"));

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  srv = await startComposerServer();
});
afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

async function ctx(over: Partial<PublishCtx> = {}): Promise<PublishCtx & { submitted: boolean }> {
  const page = await (await browser.newContext()).newPage();
  const c: any = {
    page,
    account: { externalId: "oss4", handle: "oss4", kind: "creator" },
    media: [img, img, img].map((path) => ({ path, kind: "image" })),
    caption: `Carousel ${Math.random().toString(36).slice(2, 8)}\nSwipe for more #agents`,
    signal: new AbortController().signal,
    shoot: async () => undefined,
    submitted: false,
    ...over,
  };
  c.submitting = () => (c.submitted = true);
  return c;
}

describe("Instagram poster", () => {
  it("shares a carousel and finds the new post's link on the profile", async () => {
    const c = await ctx();
    const out = await instagramPublisher({ base: srv.base }).publish(c);
    const n = srv.finals.filter((f) => f.site === "instagram").length;
    expect(srv.finals.at(-1)).toMatchObject({ site: "instagram", count: 3 });
    expect(out.url).toBe(`${srv.base}/p/POST${n}/`);
    expect(c.submitted).toBe(true);
  });

  for (const [mode, why] of [["drop", /3 items.*2/], ["otheraccount", /someone\.else/], ["trim", /caption/]] as const) {
    it(`stops before sharing (${mode})`, async () => {
      const before = srv.finals.length;
      const c = await ctx();
      await expect(instagramPublisher({ base: srv.base, query: `?${mode}=1` }).publish(c)).rejects.toThrow(why);
      expect(srv.finals.length).toBe(before);
      expect(c.submitted).toBe(false);
    });
  }

  it("waits for a video to finish processing", async () => {
    const out = await instagramPublisher({ base: srv.base }).publish(await ctx({ media: [{ path: vid, kind: "video" }] }));
    expect(out.url).toMatch(/\/p\/POST\d+\/$/);
  });

  it("aborts are PostAbort", async () => {
    await expect(instagramPublisher({ base: srv.base, query: "?drop=1" }).publish(await ctx())).rejects.toBeInstanceOf(PostAbort);
  });
});
