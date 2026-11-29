import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostAbort, type PublishCtx } from "../../server/connectors/define";
import { linkedinIdentities, linkedinPublisher } from "../../server/connectors/publishers/linkedin";
import { startComposerServer } from "../helpers/composer-server";
import { PNG } from "../helpers/media";

let browser: Browser;
let srv: Awaited<ReturnType<typeof startComposerServer>>;
const img = join(mkdtempSync(join(tmpdir(), "ah-pub-")), "a.png");
writeFileSync(img, PNG);

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  srv = await startComposerServer();
});
afterAll(async () => {
  await browser?.close();
  await srv?.close();
});

async function ctx(account: PublishCtx["account"]): Promise<PublishCtx & { submitted: boolean }> {
  const page = await (await browser.newContext()).newPage();
  const c: any = {
    page,
    account,
    media: [{ path: img, kind: "image" }, { path: img, kind: "image" }, { path: img, kind: "image" }],
    caption: "Three things we learned.\nThread below",
    signal: new AbortController().signal,
    shoot: async () => undefined,
    submitted: false,
  };
  c.submitting = () => (c.submitted = true);
  return c;
}
const me = { externalId: "yujiantang", handle: "yujiantang", kind: "personal" as const };
const oss = { externalId: "name:OSS4AI", handle: "OSS4AI", kind: "company_page" as const };

describe("LinkedIn poster", () => {
  it("posts as the profile and returns the post link", async () => {
    const out = await linkedinPublisher({ base: srv.base }).publish(await ctx(me));
    expect(out.url).toBe(`${srv.base}/feed/update/urn:li:share:42/`);
    expect(srv.finals.at(-1)).toMatchObject({ site: "linkedin", author: "Yujian Tang", count: 3 });
  });

  it("posts as a company page", async () => {
    await linkedinPublisher({ base: srv.base }).publish(await ctx(oss));
    expect(srv.finals.at(-1)).toMatchObject({ author: "OSS4AI" });
  });

  it("stops before posting if the author didn't switch", async () => {
    const before = srv.finals.length;
    const c = await ctx(oss);
    await expect(linkedinPublisher({ base: srv.base, query: "?stuck=1" }).publish(c)).rejects.toBeInstanceOf(PostAbort);
    expect(srv.finals.length).toBe(before);
    expect(c.submitted).toBe(false);
  });

  it("stops if the page isn't in the Post as list", async () => {
    await expect(linkedinPublisher({ base: srv.base }).publish(await ctx({ ...oss, handle: "Nope Inc" }))).rejects.toThrow(/Nope Inc/);
  });

  it("stops before posting if the caption changed", async () => {
    const before = srv.finals.length;
    await expect(linkedinPublisher({ base: srv.base, query: "?trim=1" }).publish(await ctx(me))).rejects.toBeInstanceOf(PostAbort);
    expect(srv.finals.length).toBe(before);
  });

  it("waits for the author row to appear", async () => {
    await linkedinPublisher({ base: srv.base, query: "?slowheader=1" }).publish(await ctx(oss));
    expect(srv.finals.at(-1)).toMatchObject({ author: "OSS4AI" });
  });

  it("throws (not an abort) when the confirmation never shows", async () => {
    const err = await linkedinPublisher({ base: srv.base, query: "?noconfirm=1", confirmMs: 1500 }).publish(await ctx(me)).catch((e) => e);
    expect(err).not.toBeInstanceOf(PostAbort);
    expect(err.message).toMatch(/confirm/);
  });

  it("stops before posting if LinkedIn dropped an image", async () => {
    const before = srv.finals.length;
    await expect(linkedinPublisher({ base: srv.base, query: "?drop=1" }).publish(await ctx(me))).rejects.toThrow(/3 images.*2/);
    expect(srv.finals.length).toBe(before);
  });

  it("stops before posting if the profile isn't the approved account", async () => {
    const before = srv.finals.length;
    await expect(linkedinPublisher({ base: srv.base }).publish(await ctx({ ...me, handle: "someone-else" }))).rejects.toBeInstanceOf(PostAbort);
    expect(srv.finals.length).toBe(before);
  });

  it("lists the identities the composer can post as", async () => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(`${srv.base}/feed/`);
    expect(await linkedinIdentities(page)).toEqual(["Yujian Tang", "OSS4AI"]);
  });
});
