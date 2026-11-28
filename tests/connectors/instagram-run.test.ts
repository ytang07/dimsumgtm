import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AnalyticsRecord } from "../../server/connectors/analytics";
import { captionFromOgTitle, instagramRun, parseInsights } from "../../server/connectors/instagram";

describe("parseInsights", () => {
  it("takes the first number after each label", () => {
    const text = "Views\nViews\n142\nFollowers\nNon-followers\nViewers\n129\nInteractions\nInteractions\n3\nLikes\n1\nComments\n0\nSaves\n1\nShares\n1.2K";
    expect(parseInsights(text)).toEqual({ views: "142", likes: "1", comments: "0", saves: "1", shares: "1.2K" });
  });
});

describe("captionFromOgTitle", () => {
  it("takes the quoted caption", () => {
    expect(captionFromOgTitle('Open Source Software for AI on Instagram: "Skill vs MCP.\n\n#AIAgents"')).toBe("Skill vs MCP.\n\n#AIAgents");
    expect(captionFromOgTitle("Instagram")).toBeUndefined();
  });
});

const posts: Record<string, { date: string; reel: boolean; caption: string; views: number }> = {
  A1: { date: "2026-11-27T10:00:00.000Z", reel: true, caption: "Agents meetup recap", views: 142 },
  B2: { date: "2026-11-20T10:00:00.000Z", reel: false, caption: "Evals 101", views: 80 },
  C3: { date: "2026-01-05T10:00:00.000Z", reel: false, caption: "Old pinned", views: 9 },
  D4: { date: "2026-01-04T10:00:00.000Z", reel: false, caption: "Old", views: 9 },
  E5: { date: "2026-01-03T10:00:00.000Z", reel: false, caption: "Old", views: 9 },
  F6: { date: "2026-01-02T10:00:00.000Z", reel: false, caption: "Old", views: 9 },
};
const html = (body: string) => `<!doctype html><html><head><title>Instagram</title></head><body>${body}</body></html>`;
let server: Server;
let base = "";
let browser: Browser;
const visits: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("content-type", "text/html");
    const url = req.url ?? "";
    visits.push(url);
    if (url === "/oss4/") {
      const grid = Object.entries(posts).map(([id, p]) => `<a href="/oss4/${p.reel ? "reel" : "p"}/${id}/">x</a>`).join("");
      return void res.end(html(`<header><a href="#">240 followers</a></header><main>${grid}</main>`));
    }
    let m = /^\/p\/(\w+)\/$/.exec(url);
    if (m && posts[m[1]]) {
      const p = posts[m[1]];
      return void res.end(`<!doctype html><html><head><title>Instagram</title><meta property="og:title" content='OSS on Instagram: "${p.caption}"'></head><body><article><a href="#">1 like</a><time datetime="${p.date}">x</time>
        <button onclick="location.href='/insights/media/${m[1]}/'">View insights</button></article></body></html>`);
    }
    m = /^\/insights\/media\/(\w+)\/$/.exec(url);
    if (m && posts[m[1]]) {
      const p = posts[m[1]];
      return void res.end(html(["Views", "Views", p.views, "Likes", 1, "Comments", 0, "Saves", 2, "Shares", 3].map((t) => `<div>${t}</div>`).join("")));
    }
    res.statusCode = 404;
    res.end(html("not found"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await chromium.launch({ channel: "chrome", headless: true });
});
afterAll(async () => {
  await browser?.close();
  await new Promise((r) => server?.close(r));
});

describe("instagramRun", () => {
  it("reads each post's insights back to the cutoff and stops after three older posts", async () => {
    const page = await (await browser.newContext()).newPage();
    const out = await instagramRun(
      { page, account: { externalId: "oss4", handle: "oss4", kind: "creator" }, since: new Date("2026-08-30"), refreshSince: new Date("2026-08-30"), pace: async () => {} },
      base,
    );
    const parsed = out.map((r) => AnalyticsRecord.parse(r));
    expect(parsed[0]).toMatchObject({ type: "account", followers: 240 });
    const postsOut = parsed.filter((r) => r.type === "post");
    expect(postsOut.map((p: any) => p.externalId)).toEqual(["A1", "B2"]);
    expect(postsOut[0]).toMatchObject({ format: "reel", views: 142, likes: 1, comments: 0, saves: 2, shares: 3, text: "Agents meetup recap", publishedAt: "2026-11-27T10:00:00.000Z", url: "https://www.instagram.com/p/A1/" });
    expect(postsOut[1]).toMatchObject({ format: "image", sourceUrl: `${base}/insights/media/B2/` });
    expect(visits).not.toContain("/p/F6/");
  });

  it("keeps what it read when the window closes partway, and says so", async () => {
    const ctxB = await browser.newContext();
    const page = await ctxB.newPage();
    let calls = 0;
    const out: any = await instagramRun(
      {
        page,
        account: { externalId: "oss4", handle: "oss4", kind: "creator" },
        since: new Date("2026-08-30"),
        refreshSince: new Date("2026-08-30"),
        pace: async () => {
          if (++calls === 2) await ctxB.close();
        },
      },
      base,
    );
    expect(out.filter((r: any) => r.type === "post").map((r: any) => r.externalId)).toEqual(["A1"]);
    expect(out.incomplete).toMatch(/closed/i);
  });
});

