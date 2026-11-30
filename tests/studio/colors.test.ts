import { describe, expect, it } from "vitest";
import { toPng } from "../../studio/assets";
import { sampleLogoColors } from "../../studio/style/colors";

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const near = (a: string, b: string) => Math.hypot(...rgb(a).map((v, i) => v - rgb(b)[i])) < 30;

describe("sampleLogoColors", () => {
  it("samples blue, yellow and white from a logo", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><rect width="200" height="100" fill="#ffffff"/><rect width="90" height="100" fill="#1b4fd6"/><circle cx="150" cy="50" r="40" fill="#f6c21a"/></svg>`;
    const { png } = await toPng(Buffer.from(svg));
    const c = await sampleLogoColors(png);
    expect(near(c.primary!, "#1b4fd6")).toBe(true);
    expect(near(c.accent!, "#f6c21a")).toBe(true);
    expect(near(c.surface!, "#ffffff")).toBe(true);
  });

  it("ignores transparent pixels and reports nothing for a grey logo", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="50" height="100" fill="#444444"/></svg>`;
    const { png } = await toPng(Buffer.from(svg));
    expect(await sampleLogoColors(png)).toEqual({});
  });
});
