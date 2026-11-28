import { describe, expect, it } from "vitest";
import { AnalyticsRecord, parseCount } from "../../server/connectors/analytics";

describe("parseCount", () => {
  it.each([
    ["12.4K", 12400],
    ["1.2M", 1200000],
    ["1,234", 1234],
    ["1.2万", 12000],
    ["3.4亿", 340000000],
    ["12.4k", 12400],
    [" 987 ", 987],
    ["2.5B", 2500000000],
    ["1.2w", 12000],
    [42, 42],
  ])("%s -> %s", (input, expected) => {
    expect(parseCount(input as string | number)).toBe(expected);
  });

  it.each(["—", "", "abc", "-", null, undefined])("%s -> null", (input) => {
    expect(parseCount(input as string | null | undefined)).toBeNull();
  });
});

describe("AnalyticsRecord", () => {
  it("rejects a post without externalId", () => {
    const r = AnalyticsRecord.safeParse({ type: "post", sourceUrl: "https://x.com/me", url: "https://x.com/me/1", format: "text" });
    expect(r.success).toBe(false);
  });
  it("parses string counts on a post", () => {
    const r = AnalyticsRecord.parse({ type: "post", sourceUrl: "https://x.com/me", url: "https://x.com/me/1", externalId: "1", format: "text", views: "12.4K", likes: "1.2万" });
    expect(r).toMatchObject({ views: 12400, likes: 12000 });
  });
});
