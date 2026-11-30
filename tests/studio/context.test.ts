import { describe, expect, it } from "vitest";
import { buildSourceContext } from "../../studio/create/context";
import type { Passage, Source, SourceImage } from "../../studio/types";

const source = (id: number, title: string): Source => ({
  id, kind: "arxiv", origin: `https://arxiv.org/abs/${id}`, title, authors: ["Ann"], publishedAt: null, mine: false, status: "ready", error: null, addedAt: 1, readAt: 1,
});
let pid = 0;
const passages = (sourceId: number, count: number, len: number): Passage[] =>
  Array.from({ length: count }, (_, i) => ({ id: ++pid, sourceId, n: i + 1, section: "Results", text: "x".repeat(len) }));

describe("buildSourceContext", () => {
  const big = source(1, "Big paper");
  const small = source(2, "Small post");
  const bigPassages = passages(1, 400, 1000);
  const smallPassages = passages(2, 20, 500);

  it("fits a huge source into the budget and says what it cut", () => {
    const { text, note } = buildSourceContext([big, small], [...bigPassages, ...smallPassages], [], 150_000);
    expect(text.length).toBeLessThanOrEqual(150_000);
    expect(text).toContain(`[P${smallPassages.at(-1)!.id}]`);
    expect(note).toMatch(/^Read the first \d+ of 400 passages of "Big paper"\.$/);
    // The small source's unused share went to the big one.
    const kept = Number(/first (\d+)/.exec(note!)![1]);
    expect(kept).toBeGreaterThan(75);
    expect(text).toContain(`[P${bigPassages[kept - 1].id}]`);
    expect(text).not.toContain(`[P${bigPassages[kept].id}]`);
  });

  it("writes passages and images in the agreed form and has no note when nothing was cut", () => {
    const p: Passage = { id: 7, sourceId: 2, n: 1, section: "Intro", text: "Errors fell 31%." };
    const img: SourceImage = { id: 3, sourceId: 2, n: 1, path: "/x.png", width: 10, height: 10, caption: "Figure 1", description: "A bar chart", slideWorthy: true };
    const { text, note } = buildSourceContext([small], [p], [img]);
    expect(text).toContain('[P7] (Small post, Intro) Errors fell 31%.');
    expect(text).toContain("[I3] Figure 1 — A bar chart");
    expect(note).toBeNull();
  });
});
