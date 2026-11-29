import { writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostAbort, type PublishCtx } from "../../server/connectors/define";
import { sameText } from "../../server/connectors/publishers/common";
import { xPublisher } from "../../server/connectors/publishers/x";
import { startComposerServer } from "../helpers/composer-server";
import { PNG } from "../helpers/media";

let browser: Browser;
let srv: Awaited<ReturnType<typeof startComposerServer>>;
const dir = mkdtempSync(join(tmpdir(), "ah-pub-"));
const img = join(dir, "a.png");
writeFileSync(img, PNG);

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
    account: { externalId: "me", handle: "me", kind: "personal" },
    media: [{ path: img, kind: "image" }, { path: img, kind: "image" }],
    caption: "Shipping the agent hub today.\nMore soon #agents",
    signal: new AbortController().signal,
    shoot: async () => undefined,
    submitted: false,
    ...over,
  };
  c.submitting = () => (c.submitted = true);
  return c;
}

describe("sameText", () => {
  it("ignores spacing and paragraph differences only", () => {
    expect(sameText("a\nb  c", "a\n\nb c ")).toBe(true);
    expect(sameText("hello world", "hello worl")).toBe(false);
  });
});

describe("X poster", () => {
  it("posts the caption and images and returns the post link", async () => {
    const c = await ctx();
    const out = await xPublisher({ base: srv.base }).publish(c);
    expect(out.url).toBe(`${srv.base}/me/status/1234567890`);
    expect(srv.finals.at(-1)).toMatchObject({ site: "x", count: 2 });
    expect(sameText(srv.finals.at(-1)!.caption, c.caption)).toBe(true);
    expect(c.submitted).toBe(true);
  });

  it("stops before posting if the composer changed the caption", async () => {
    const before = srv.finals.length;
    const c = await ctx();
    await expect(xPublisher({ base: srv.base, query: "?trim=1" }).publish(c)).rejects.toBeInstanceOf(PostAbort);
    expect(srv.finals.length).toBe(before);
    expect(c.submitted).toBe(false);
  });

  it("stops before posting if a different X account is signed in", async () => {
    const before = srv.finals.length;
    await expect(xPublisher({ base: srv.base }).publish(await ctx({ account: { externalId: "other", handle: "@other", kind: "personal" } }))).rejects.toThrow(/@?me.*other|other.*me/);
    expect(srv.finals.length).toBe(before);
  });

  it("stops before posting if an image was dropped", async () => {
    const before = srv.finals.length;
    await expect(xPublisher({ base: srv.base, query: "?drop=1" }).publish(await ctx())).rejects.toThrow(/2 images.*1/);
    expect(srv.finals.length).toBe(before);
  });

  it("throws (not an abort) when the confirmation never shows, so the post is marked unsure", async () => {
    const c = await ctx();
    const err = await xPublisher({ base: srv.base, query: "?noconfirm=1", confirmMs: 1500 }).publish(c).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(PostAbort);
    expect(err.message).toMatch(/confirm/);
    expect(c.submitted).toBe(true);
  });
});
