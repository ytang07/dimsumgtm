import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveRef, snapshot } from "../../server/runtime/snapshot";

const html = readFileSync(join(__dirname, "../fixtures/pages/analytics.html"), "utf8");
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
afterAll(async () => browser?.close());

describe("snapshot", () => {
  it("lists visible controls with refs and groups inline text", async () => {
    const page = await browser.newPage();
    await page.setContent(html);
    const snap = await snapshot(page);
    expect(snap.text).toMatch(/\[e\d+\] button "Last 7 days"/);
    expect(snap.text).toContain('text "Impressions 12.4K"');
    expect(snap.text).toMatch(/\[e\d+\] button "Follow"/);
    expect(snap.text).toMatch(/\[e\d+\] textbox "Search"/);
    expect(snap.text).not.toContain("Hidden button");
    expect(snap.text).not.toContain("Secret 999");
    const ref = [...snap.refs.entries()].find(([, v]) => v.name === "Last 7 days")![0];
    await resolveRef(page, ref).click();
    expect(await page.title()).toBe("clicked-7");
  });

  it("caps output at 40,000 characters", async () => {
    const page = await browser.newPage();
    await page.setContent(`<body>${Array.from({ length: 3000 }, (_, i) => `<p>row ${i} ${"x".repeat(30)}</p>`).join("")}</body>`);
    const snap = await snapshot(page);
    expect(snap.text.length).toBeLessThanOrEqual(40_100);
    expect(snap.text).toContain("[snapshot truncated]");
  });

  it("reads only the open dialog when a post is shown over the page", async () => {
    const page = await browser.newPage();
    await page.setContent(`<main>${Array.from({ length: 50 }, (_, i) => `<a href="/p/${i}/">post ${i}</a>`).join("")}</main>
      <div role="dialog" aria-modal="true"><span>142 views</span><button>View insights</button></div>`);
    const snap = await snapshot(page);
    expect(snap.text).toContain("dialog open");
    expect(snap.text).toContain('text "142 views"');
    expect(snap.text).not.toContain("post 3");
  });

  it("shows the exact date behind relative times", async () => {
    const page = await browser.newPage();
    await page.setContent(`<a href="/p/1/"><time datetime="2026-11-28T09:00:00.000Z">3 hours ago</time></a>`);
    const snap = await snapshot(page);
    expect(snap.text).toContain("3 hours ago (2026-11-28T09:00:00.000Z)");
  });
});

