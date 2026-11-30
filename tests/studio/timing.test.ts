import { describe, expect, it } from "vitest";
import { deckTiming, slideSeconds, slideWords } from "../../studio/templates/timing";

const slide = (n: number, take: string | null = null) => ({ slots: { heading: Array(n).fill("w").join(" ") }, take });

describe("slide timing", () => {
  it("counts words in every slot, list items, sides and the take", () => {
    expect(slideWords({ slots: { heading: "a b", items: ["c d", "e"], left: { label: "f", text: "g h" } }, take: "i j" })).toBe(10);
  });
  it("holds short slides 3.5 s and caps long ones at 9 s", () => {
    expect(slideSeconds(slide(0), "normal")).toBe(3.5);
    expect(slideSeconds(slide(40), "normal")).toBe(9);
    expect(slideSeconds(slide(10), "normal")).toBeCloseTo(5.7);
  });
  it("scales with speed", () => {
    expect(slideSeconds(slide(10), "slow")).toBeCloseTo(5.7 * 1.3);
    expect(slideSeconds(slide(10), "fast")).toBeCloseTo(5.7 * 0.8);
  });
  it("overlaps transitions, or not when there are none", () => {
    const slides = [slide(0), slide(10), slide(40)];
    const fade = deckTiming(slides, { speed: "normal", transition: "fade" }, 30);
    expect(fade.slideFrames).toEqual([105, 171, 270]);
    expect(fade.transitionFrames).toBe(15);
    expect(fade.total).toBe(105 + 171 + 270 - 30);
    expect(deckTiming(slides, { speed: "normal", transition: "none" }, 30).total).toBe(546);
  });
});
