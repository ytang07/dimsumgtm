import { describe, expect, it } from "vitest";
import { checkTarget, xLength } from "../../server/publish/limits";

const img = { kind: "image" as const };
const vid = { kind: "video" as const };
const pdf = { kind: "pdf" as const };
const gif = { kind: "image" as const, mime: "image/gif" };

describe("xLength", () => {
  it("counts a link as 23 and CJK as 2", () => {
    expect(xLength("hi https://example.com/very/long/path")).toBe(26);
    expect(xLength("你好")).toBe(4);
  });
});

describe("checkTarget", () => {
  it("X", () => {
    expect(checkTarget("x", { caption: "hi", media: [img, img, img, img, img] })).toEqual(["X allows up to 4 images."]);
    expect(checkTarget("x", { caption: "hi", media: [img, vid] })).toEqual(["X allows images or one video, not both."]);
    expect(checkTarget("x", { caption: "a".repeat(281), media: [] })).toEqual(["X allows 280 characters; this is 281."]);
    expect(checkTarget("x", { caption: "text only", media: [] })).toEqual([]);
    expect(checkTarget("x", { caption: "hi", media: [pdf] })).toEqual(["X doesn't take PDFs."]);
  });
  it("Instagram", () => {
    expect(checkTarget("instagram", { caption: "hi", media: [] })).toEqual(["Instagram needs at least one image or video."]);
    expect(checkTarget("instagram", { caption: Array.from({ length: 31 }, (_, i) => `#t${i}`).join(" "), media: [img] })).toEqual([
      "Instagram allows 30 hashtags; this has 31.",
    ]);
    expect(checkTarget("instagram", { caption: "hi", media: Array(21).fill(img) })).toEqual(["Instagram allows up to 20 items."]);
    expect(checkTarget("instagram", { caption: "a".repeat(2201), media: [img] })).toEqual(["Instagram allows 2,200 characters; this is 2,201."]);
    expect(checkTarget("instagram", { caption: "hi", media: [img, vid] })).toEqual([]);
  });
  it("LinkedIn", () => {
    expect(checkTarget("linkedin", { caption: "hi", title: "Deck", media: [pdf] })).toEqual(["LinkedIn's composer doesn't take PDFs."]);
    expect(checkTarget("linkedin", { caption: "hi", media: [vid, img] })).toEqual(["LinkedIn takes images or one video, not both."]);
    expect(checkTarget("linkedin", { caption: "a".repeat(3001), media: [] })).toEqual(["LinkedIn allows 3,000 characters; this is 3,001."]);
    expect(checkTarget("linkedin", { caption: "text only", media: [] })).toEqual([]);
    expect(checkTarget("linkedin", { caption: "hi", media: [vid, vid] })).toEqual(["LinkedIn allows one video."]);
  });
  it("needs some text or media everywhere", () => {
    expect(checkTarget("linkedin", { caption: "  ", media: [] })).toEqual(["Add a caption or media."]);
  });

  it("GIFs: one on its own on X and LinkedIn, none on Instagram", () => {
    expect(checkTarget("x", { caption: "hi", media: [gif] })).toEqual([]);
    expect(checkTarget("linkedin", { caption: "hi", media: [gif] })).toEqual([]);
    expect(checkTarget("x", { caption: "hi", media: [gif, img] })).toEqual(["X takes one GIF on its own, with no other images or video."]);
    expect(checkTarget("linkedin", { caption: "hi", media: [gif, gif] })).toEqual(["LinkedIn takes one GIF on its own, with no other images or video."]);
    expect(checkTarget("instagram", { caption: "hi", media: [gif] })).toEqual(["Instagram doesn't take GIFs. Publish the MP4 instead."]);
  });
});
