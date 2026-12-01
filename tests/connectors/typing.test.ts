import { describe, expect, it } from "vitest";
import { humanDelay, keystrokes } from "../../server/connectors/publishers/common";

describe("typing a caption like a person", () => {
  it("presses one key per character, with Enter between lines", () => {
    expect(keystrokes("Hi 👋\nyou")).toEqual(["H", "i", " ", "👋", "Enter", "y", "o", "u"]);
    expect(keystrokes("a\r\n\r\nb")).toEqual(["a", "Enter", "Enter", "b"]);
  });

  it("closes a hashtag or mention suggestion with a space before Enter, but adds nothing at the end", () => {
    expect(keystrokes("Read this #AI\nnext").join("")).toBe("Read this #AI Enternext");
    expect(keystrokes("thanks @yujian_tang").join("")).toBe("thanks @yujian_tang");
    expect(keystrokes("email me@x.com\nok").join("")).toBe("email me@x.comEnterok");
    expect(keystrokes("#1 tip").join("")).toBe("#1 tip");
  });

  it("varies the gap between keys and pauses longer after sentences", () => {
    const mid = () => 0.5;
    expect(humanDelay("a", "b", 1, mid)).toBe(90);
    expect(humanDelay(".", " ", 1, mid)).toBeGreaterThan(humanDelay("a", "b", 1, mid) + 200);
    expect(humanDelay("a", "b", 0.5, mid)).toBe(45);
    const seen = new Set(Array.from({ length: 50 }, () => humanDelay("a", "b")));
    expect(seen.size).toBeGreaterThan(10);
  });
});
