import { describe, expect, it } from "vitest";
import { findUntracedNumbers, numbersIn } from "../../server/report/trace";

describe("findUntracedNumbers", () => {
  it("accepts abbreviated counts and percentages that match the data", () => {
    expect(findUntracedNumbers("Followers rose to 12.4K (+3%)", [{ followers: 12400 }, { change: 0.03 }])).toEqual([]);
  });
  it("flags numbers that aren't in the data", () => {
    expect(findUntracedNumbers("Followers rose to 12.4K (+3%)", [{ followers: 12000 }])).toEqual(["12.4K", "+3%"]);
  });
  it("exempts small counts, years and dates", () => {
    expect(findUntracedNumbers("Top 3 posts in 2026, best on Nov 20 and 2026-11-21", [])).toEqual([]);
  });
  it("matches comma numbers, decimals at shown precision, and nested results", () => {
    expect(findUntracedNumbers("1,234 views, mean 33.3 likes, rate 4.2%", [{ rows: [{ views: 1234, mean: 33.3333, er: 0.0421 }] }])).toEqual([]);
  });
  it("ignores the Data used section, links and code", () => {
    const md = "Saw [post](https://x.com/me/status/98765) and `id 4444`.\n\n## Data used\n- 99999 rows";
    expect(findUntracedNumbers(md, [])).toEqual([]);
  });
  it("reads Chinese abbreviations", () => {
    expect(findUntracedNumbers("收藏 1.2万", [{ saves: 12000 }])).toEqual([]);
  });
});

describe("numbersIn", () => {
  it("reads plain, comma, percent and Chinese-abbreviated numbers", () => {
    expect(numbersIn("31% of 12,000 and 1.2万")).toEqual(expect.arrayContaining([31, 12000]));
    expect(numbersIn("1.2万 and 3.4K")).toEqual([12000, 3400]);
  });
});
