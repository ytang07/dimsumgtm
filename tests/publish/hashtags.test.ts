import { describe, expect, it } from "vitest";
import { appendHashtags, normalizeHashtags } from "../../server/publish/hashtags";
import { xLength } from "../../server/publish/limits";

describe("editable inline hashtag suggestions", () => {
  it("normalizes tags and rejects phrases, punctuation and numeric-only tags", () => {
    expect(normalizeHashtags([" AI ", "#ai", "#机器学习", "#Agent_Memory", "two words", "#tag!", "##tag", "123"])).toEqual(["#AI", "#机器学习", "#Agent_Memory"]);
  });

  it("preserves user wording and formatting, deduplicates case-insensitively and is repeatable", () => {
    const caption = "My edited  wording.\n\n(#AI), #机器学习!";
    const next = appendHashtags(caption, ["ai", "机器学习", "AgentMemory"]);
    expect(next).toBe(`${caption}\n\n#AgentMemory`);
    expect(appendHashtags(next, ["AI", "AgentMemory"])).toBe(next);
  });

  it("uses at most three main tags and two X tags, counting existing tags", () => {
    expect(appendHashtags("Caption", ["AI", "Agents", "Memory", "Extra"])).toBe("Caption\n\n#AI #Agents #Memory");
    expect(appendHashtags("Caption #AI", ["AI", "Agents", "Memory"], "x")).toBe("Caption #AI\n\n#Agents");
    expect(appendHashtags("#AI #Agents #Mine", ["Other"], "x")).toBe("#AI #Agents #Mine");
  });

  it("skips tags that exceed limits without trimming user text, and counts X links as 23", () => {
    const full = "x".repeat(279);
    expect(appendHashtags(full, ["AI"], "x")).toBe(full);
    expect(appendHashtags("x".repeat(2199), ["AI"])).toBe("x".repeat(2199));
    const caption = `Read https://example.com/${"path".repeat(100)}`;
    const next = appendHashtags(caption, ["AI", "Agents"], "x");
    expect(next).toBe(`${caption}\n\n#AI #Agents`);
    expect(xLength(next)).toBeLessThanOrEqual(280);
  });
  it("uses LinkedIn's 3,000-character budget and Instagram's 2,200-character budget", () => {
    const caption = "l".repeat(2900);
    expect(appendHashtags(caption, ["AI", "Agents"], "linkedin")).toBe(`${caption}\n\n#AI #Agents`);
    expect(appendHashtags("l".repeat(2999), ["AI"], "linkedin")).toBe("l".repeat(2999));
    expect(appendHashtags("i".repeat(2199), ["AI"], "instagram")).toBe("i".repeat(2199));
  });

  it("checks every inheriting platform's length rules and uses the X tag cap", () => {
    expect(appendHashtags("Caption", ["AI", "Agents", "Memory"], ["linkedin", "x"])).toBe("Caption\n\n#AI #Agents");
    const longUrl = `Read https://example.com/${"path".repeat(600)}`;
    expect(appendHashtags(longUrl, ["AI"], ["x"])).toBe(`${longUrl}\n\n#AI`);
    expect(appendHashtags(longUrl, ["AI"], ["x", "instagram"])).toBe(longUrl);
    expect(appendHashtags("i".repeat(2190), ["AI", "Agents"], ["linkedin", "instagram"])).toBe(`${"i".repeat(2190)}\n\n#AI`);
  });

  it("does not append to an already over-limit inherited caption and keeps the no-target default", () => {
    const over = "  My exact wording\n" + "x".repeat(281);
    expect(appendHashtags(over, ["AI"], ["x", "linkedin"])).toBe(over);
    expect(appendHashtags("Caption", ["AI", "Agents", "Memory"], [])).toBe("Caption\n\n#AI #Agents #Memory");
    expect(appendHashtags("x".repeat(2199), ["AI"], [])).toBe("x".repeat(2199));
  });

});
