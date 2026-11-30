import { describe, expect, it } from "vitest";
import { deriveInfographic, checkInfographic } from "../../studio/create/infographic";
import type { ScriptCtx } from "../../studio/create/script";
import { DEFAULT_SETTINGS } from "../../studio/style/store";
import type { Passage, Slide, Source } from "../../studio/types";
import { call, scriptedProvider } from "../helpers/scripted-provider";

const P = (id: number, text: string): Passage => ({ id, sourceId: 1, n: id, section: null, text });
const passages = [P(11, "ReAct reached 60.9 on FEVER against 56.3 for chain-of-thought."), P(12, "On HotPotQA, chain-of-thought scored 29.4 and ReAct 27.4."), P(13, "Unrelated passage with 99 in it.")];
const source: Source = { id: 1, kind: "arxiv", origin: "https://arxiv.org/abs/2210.03629", title: "ReAct", authors: ["Yao", "Zhao"], publishedAt: null, mine: false, status: "ready", error: null, addedAt: 0, readAt: 0 };
const ctx: ScriptCtx = {
  sourceText: passages.map((p) => `[P${p.id}] ${p.text}`).join("\n"), rules: [{ id: 1, text: "No emoji.", status: "active", replacedBy: null, projectId: null, checkin: null, createdAt: 0 }],
  settings: DEFAULT_SETTINGS, sources: [source], passageIds: new Set(passages.map((p) => p.id)), imageIds: new Set(), passages: new Map(passages.map((p) => [p.id, p])),
};
const claim = (text: string, ids: number[]) => ({ text, kind: "fact" as const, passageIds: ids, status: "traced" as const, reason: null, keptAt: null });
const slides: Slide[] = [
  { n: 1, layout: "cover", slots: { hook: "ReAct" }, figureImageId: null, take: null, claims: [], issues: [], changedInReview: false },
  { n: 2, layout: "comparison", slots: { heading: "Split", left: { label: "FEVER", text: "60.9" }, right: { label: "HotPotQA", text: "29.4" } }, figureImageId: null, take: null, claims: [claim("FEVER 60.9", [11]), claim("HotPotQA 29.4", [12])], issues: [], changedInReview: false },
];
const point = (label: string, text: string, ids: number[]) => ({ label, text, claims: [{ text, kind: "fact", passageIds: ids }] });
const good = {
  title: "ReAct, in one page",
  subtitle: "Where acting beats thinking",
  points: [point("FEVER", "ReAct scored 60.9 on FEVER.", [11]), point("HotPotQA", "Chain-of-thought scored 29.4 on HotPotQA.", [12]), point("Takeaway", "ReAct reached 61.5 here.", [11])],
  stat: { value: "60.9", label: "ReAct on FEVER", claims: [{ text: "ReAct 60.9 on FEVER", kind: "fact", passageIds: [11] }] },
  take: "Pick the method per task.",
};

describe("deriveInfographic", () => {
  it("condenses the approved slides into one page, tracing every point", async () => {
    const provider = scriptedProvider([[call("write_infographic", good)]]);
    const info = await deriveInfographic(provider, ctx, slides, "Keep it for engineers.");
    expect(info).toMatchObject({ title: "ReAct, in one page", subtitle: "Where acting beats thinking", take: "Pick the method per task.", issues: [] });
    expect(info.points.map((p) => p.claims[0].status)).toEqual(["traced", "traced", "flagged"]);
    expect(info.points[2].claims[0].reason).toBe("Number not in source: 61.5");
    expect(info.stat!.claims[0].status).toBe("traced");
    expect(info.credits).toBe("Sources: ReAct — Yao, Zhao");
    const sent = JSON.stringify(provider.requests[0]);
    expect(sent).toContain("Keep it for engineers.");
    expect(sent).toContain("No emoji.");
    expect(sent).toContain("FEVER 60.9");
  });

  it("refuses two points, and passages the slides never cited, then gives up after one retry", async () => {
    const two = { ...good, points: good.points.slice(0, 2) };
    const provider = scriptedProvider([[call("write_infographic", two)], [call("write_infographic", { ...good, points: [point("A", "a", [13]), ...good.points.slice(1)] })]]);
    await expect(deriveInfographic(provider, ctx, slides, null)).rejects.toThrow(/Couldn't get a usable infographic/);
    expect(JSON.stringify(provider.requests[1])).toMatch(/points/);
    expect(provider.requests).toHaveLength(2);
  });

  it("accepts four points (a 2×2 grid) and no stat or take", async () => {
    const four = { title: "Four", points: [...good.points.slice(0, 2), point("C", "ReAct grounds each step.", [11]), point("D", "CoT reasons alone.", [12])] };
    const info = await deriveInfographic(scriptedProvider([[call("write_infographic", four)]]), ctx, slides, null);
    expect(info.points).toHaveLength(4);
    expect(info).toMatchObject({ subtitle: null, stat: null, take: null });
  });
});

describe("checkInfographic", () => {
  it("keeps kept claims and flags a point with no source", () => {
    const info = checkInfographic(
      {
        title: "T", subtitle: null, take: null, credits: null, issues: [], stat: null,
        points: [
          { label: "A", text: "Up 99%.", claims: [{ ...claim("Up 99%", [11]), status: "kept", keptAt: 1 }] },
          { label: "B", text: "No claim here.", claims: [] },
          { label: "C", text: "ReAct 60.9.", claims: [claim("ReAct 60.9", [11])] },
        ],
      },
      ctx.passages,
    );
    expect(info.points.map((p) => p.claims.map((c) => c.status))).toEqual([["kept"], ["flagged"], ["traced"]]);
    expect(info.points[1].claims[0].reason).toBe("No source passage");
  });
});
