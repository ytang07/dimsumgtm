import { describe, expect, it } from "vitest";
import { splitPassages } from "../../studio/library/passages";

describe("splitPassages", () => {
  it("merges short paragraphs and splits long ones at a sentence end", () => {
    const out = splitPassages([
      { section: "Intro", text: "Short one." },
      { section: "Intro", text: "A".repeat(250) + "." },
      { section: "Intro", text: "Sentence. ".repeat(200) },
    ]);
    expect(out[0].text.startsWith("Short one. AAA")).toBe(true);
    expect(out.every((p) => p.text.length <= 1200)).toBe(true);
    expect(out.slice(1).every((p) => /[.?!。]$/.test(p.text))).toBe(true);
    expect(out.length).toBeGreaterThan(2);
  });
  it("collapses whitespace, drops empties and does not merge across sections", () => {
    const out = splitPassages([
      { section: "A", text: "  tiny \n\n text " },
      { section: null, text: "   " },
      { section: "B", text: "B".repeat(300) },
    ]);
    expect(out).toEqual([{ section: "A", text: "tiny text" }, { section: "B", text: "B".repeat(300) }]);
  });
  it("splits Chinese text at 。 and hard-cuts text with no sentence end", () => {
    const zh = splitPassages([{ section: null, text: "句子。".repeat(500) }]);
    expect(zh.length).toBeGreaterThan(1);
    expect(zh.every((p) => p.text.length <= 1200 && p.text.endsWith("。"))).toBe(true);
    const blob = splitPassages([{ section: null, text: "x".repeat(2500) }]);
    expect(blob.map((p) => p.text.length)).toEqual([1200, 1200, 100]);
  });
});
