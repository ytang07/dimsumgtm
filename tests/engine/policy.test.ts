import { describe, expect, it } from "vitest";
import { createPolicy } from "../../server/engine/policy";
import { testConnector } from "../helpers/connector";

const ig = testConnector({ domains: ["instagram.com"] });
const cap = ig.capabilities["analytics.read"];

describe("policy.checkUrl", () => {
  const p = createPolicy(ig, cap);
  it("allows the domain and subdomains", () => {
    expect(p.checkUrl("https://www.instagram.com/x").ok).toBe(true);
    expect(p.checkUrl("https://instagram.com/").ok).toBe(true);
  });
  it.each(["https://evil-instagram.com", "https://instagram.com.evil.io", "javascript:alert(1)", "file:///etc/passwd", "not a url"])(
    "refuses %s",
    (url) => expect(p.checkUrl(url).ok).toBe(false),
  );
});

describe("policy.checkClick", () => {
  const p = createPolicy(ig, cap);
  it.each(["Follow", "Like", "Post", "Send", "Delete", "Message", "Comment", "Subscribe", "Repost", "Share", "follow back", "关注", "点赞", "发布", "删除", "私信", "评论", "收藏"])(
    "refuses %s",
    (name) => expect(p.checkClick({ role: "button", name }).ok).toBe(false),
  );
  it.each(["Last 7 days", "Analytics", "Posts", "数据中心", "Following", "Followers", "Likes", "Comments", "Post impressions"])("allows %s", (name) =>
    expect(p.checkClick({ role: "tab", name }).ok).toBe(true),
  );
});

describe("policy.checkType", () => {
  it("refuses typing in a read capability unless allowed", () => {
    expect(createPolicy(ig, cap).checkType({ role: "textbox", name: "Search" }).ok).toBe(false);
    const allowed = createPolicy(ig, { ...cap, allowTypeInto: ["date range"] });
    expect(allowed.checkType({ role: "textbox", name: "Date range start" }).ok).toBe(true);
    expect(allowed.checkType({ role: "textbox", name: "Write a caption" }).ok).toBe(false);
  });
});

describe("policy.tick", () => {
  it("refuses past maxSteps", () => {
    const p = createPolicy(testConnector({ limits: { minDelayMs: 0, maxPages: 5, maxSteps: 2, maxMinutes: 5 } }), cap);
    expect(p.tick("step").ok).toBe(true);
    expect(p.tick("step").ok).toBe(true);
    expect(p.tick("step")).toEqual({ ok: false, reason: "step limit (2) reached" });
  });
  it("refuses past maxPages", () => {
    const p = createPolicy(testConnector({ limits: { minDelayMs: 0, maxPages: 1, maxSteps: 50, maxMinutes: 5 } }), cap);
    expect(p.tick("page").ok).toBe(true);
    expect(p.tick("page")).toEqual({ ok: false, reason: "page limit (1) reached" });
  });
});
