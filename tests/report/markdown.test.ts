import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../server/report/markdown";

describe("renderMarkdown", () => {
  it("escapes raw HTML from scraped captions", () => {
    const html = renderMarkdown('Caption: <img src=x onerror="alert(1)"> <script>alert(2)</script>');
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).toContain("&lt;script&gt;");
  });
  it("drops non-http links", () => {
    const html = renderMarkdown("[click](javascript:alert(1)) and [post](https://x.com/me/status/1)");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://x.com/me/status/1"');
  });
  it("renders tables", () => {
    expect(renderMarkdown("| a | b |\n|---|---|\n| 1 | 2 |")).toContain("<table>");
  });
});
