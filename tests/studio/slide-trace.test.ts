import { describe, expect, it } from "vitest";
import { checkSlides } from "../../studio/create/trace";
import type { Claim, LayoutId, Passage, Slide } from "../../studio/types";

const passage = (id: number, text: string): Passage => ({ id, sourceId: 1, n: id, section: null, text });
const claim = (over: Partial<Claim>): Claim => ({ text: "", kind: "fact", passageIds: [1], status: "traced", reason: null, keptAt: null, ...over });
const slide = (layout: LayoutId, slots: Record<string, unknown>, claims: Claim[], take: string | null = null): Slide => ({
  n: 1, layout, slots, figureImageId: null, take, claims, issues: [], changedInReview: false,
});
const check = (s: Slide, ps: Passage[]) => checkSlides([s], new Map(ps.map((p) => [p.id, p])))[0];

describe("checkSlides", () => {
  it("flags a number that isn't in the linked passage", () => {
    const out = check(slide("point", { heading: "Fewer errors", body: "Errors fell 38%" }, [claim({ text: "Errors fell" })]), [passage(1, "errors fell 31%")]);
    expect(out.claims[0]).toMatchObject({ status: "flagged", reason: "Number not in source: 38%" });
    const own = check(slide("point", { heading: "Fewer errors", body: "Errors fell" }, [claim({ text: "Errors fell 38%" })]), [passage(1, "errors fell 31%")]);
    expect(own.claims[0]).toMatchObject({ status: "flagged", reason: "Number not in source: 38%" });
    const ok = check(slide("point", { heading: "Fewer errors", body: "Errors fell 31%" }, [claim({ text: "Errors fell 31%" })]), [passage(1, "errors fell 31%")]);
    expect(ok.claims[0]).toMatchObject({ status: "traced", reason: null });
  });

  it("checks numbers nested in list items and comparison sides", () => {
    const out = check(slide("comparison", { heading: "A vs B", left: { label: "A", text: "42 wins" }, right: { label: "B", text: "17 wins" } },
      [claim({ text: "A beats B", kind: "comparison", passageIds: [1, 2] })]), [passage(1, "A had 42 wins"), passage(2, "B had 18 wins")]);
    expect(out.claims[0]).toMatchObject({ status: "flagged", reason: "Number not in source: 17" });
  });

  it("traces 1.2万 against 12,000", () => {
    const out = check(slide("stat", { value: "1.2万", label: "users" }, [claim({ text: "1.2万 users" })]), [passage(1, "12,000 users")]);
    expect(out.claims[0]).toMatchObject({ status: "traced" });
  });

  it("flags a claim with no passage, and a factual slide with no claims", () => {
    expect(check(slide("point", { heading: "H", body: "B" }, [claim({ text: "x", passageIds: [] })]), []).claims[0]).toMatchObject({ status: "flagged", reason: "No source passage" });
    const bare = check(slide("point", { heading: "Big idea", body: "B" }, []), []);
    expect(bare.claims).toEqual([expect.objectContaining({ text: "Big idea", status: "flagged", reason: "No source passage" })]);
    expect(check(slide("cover", { hook: "Hello" }, []), []).claims).toEqual([]);
  });

  it("flags a comparison with one side", () => {
    const out = check(slide("comparison", { heading: "A vs B", left: { label: "A", text: "fast" }, right: { label: "B", text: "slow" } },
      [claim({ text: "A is faster than B", kind: "comparison", passageIds: [1] })]), [passage(1, "A is fast")]);
    expect(out.claims[0]).toMatchObject({ status: "flagged", reason: "Comparison needs a source for each side" });
  });

  it("traces a one-passage comparison when two or more numbers all trace to it", () => {
    const sl = (text: string) => slide("comparison", { heading: "H", left: { label: "A", text: "x" }, right: { label: "B", text: "y" } }, [claim({ text, kind: "comparison", passageIds: [1] })]);
    const ps = [passage(1, "ReAct 60.9 on the task, CoT 56.3 on the task")];
    expect(check(sl("ReAct 60.9 vs CoT 56.3"), ps).claims[0]).toMatchObject({ status: "traced", reason: null });
    expect(check(sl("ReAct beats CoT"), ps).claims[0]).toMatchObject({ status: "flagged", reason: "Comparison needs a source for each side" });
    expect(check(sl("ReAct 60.9 beats CoT"), ps).claims[0]).toMatchObject({ status: "flagged", reason: "Comparison needs a source for each side" });
  });

  it("flags a misquoted quote and accepts curly quotes", () => {
    const ps = [passage(1, 'She said "Ship  it today, not   tomorrow."')];
    const good = check(slide("quote", { quote: "“ship it today”", attribution: "She" }, [claim({ text: "“Ship it today, not tomorrow.”", kind: "quote" })]), ps);
    expect(good.claims[0].status).toBe("traced");
    const bad = check(slide("quote", { quote: "ship it now", attribution: "She" }, [claim({ text: '"Ship it now"', kind: "quote" })]), ps);
    expect(bad.claims[0]).toMatchObject({ status: "flagged", reason: "Quote not found in source" });
  });

  it("keeps a kept claim kept", () => {
    const out = check(slide("point", { heading: "H", body: "B" }, [claim({ text: "x", passageIds: [], status: "kept", keptAt: 5, reason: "No source passage" })]), []);
    expect(out.claims[0]).toMatchObject({ status: "kept", keptAt: 5 });
  });

  it("doesn't flag an untraced slot number when every claim on the slide is kept", () => {
    expect(check(slide("point", { heading: "H", body: "Errors fell 38%" }, [claim({ text: "Errors fell", status: "kept", keptAt: 5 })]), [passage(1, "errors fell 31%")]).claims[0]).toMatchObject({ status: "kept", reason: null });
  });

  it("re-traces a claim that was flagged before", () => {
    const out = check(slide("point", { heading: "H", body: "B" }, [claim({ text: "x", status: "flagged", reason: "No source passage" })]), [passage(1, "x")]);
    expect(out.claims[0]).toMatchObject({ status: "traced", reason: null });
  });

  it("leaves the take unchecked", () => {
    const out = check(slide("point", { heading: "H", body: "Errors fell 31%" }, [claim({ text: "Errors fell 31%" })], "I think 90% of teams skip this"), [passage(1, "errors fell 31%")]);
    expect(out.claims[0].status).toBe("traced");
  });

  it("doesn't check the closing credits", () => {
    expect(check(slide("closing", { cta: "Follow", credits: "Sources: Paper 2024 — 99 authors" }, []), []).claims).toEqual([]);
  });
});
