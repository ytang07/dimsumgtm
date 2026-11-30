import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { getBundle, renderSlides } from "../../studio/create/render";
import { DEFAULT_KIT } from "../../studio/style/store";
import type { Slide } from "../../studio/types";

// Every layout's still, compared pixel for pixel with the recorded PNGs in tests/fixtures/stills.
// Set RECORD_STILLS=1 to record them again after a deliberate design change.
const FIXTURES = join(import.meta.dirname, "../fixtures/stills");
const outDir = join(tmpdir(), "studio-stills-identity");
const slide = (n: number, layout: Slide["layout"], slots: Record<string, unknown>, extra: Partial<Slide> = {}): Slide => ({
  n, layout, slots, figureImageId: null, take: null, claims: [], issues: [], changedInReview: false, ...extra,
});
const SLIDES: Slide[] = [
  slide(1, "cover", { hook: "Agents that check their own work", subhook: "What ReAct changed" }),
  slide(2, "point", { heading: "Reason, then act", body: "Interleaving thoughts with tool calls cut hallucination on HotpotQA." }, { take: "This is the part people miss." }),
  slide(3, "list", { heading: "Three takeaways", items: ["Think out loud", "Look things up", "Check the result"] }),
  slide(4, "grid", { heading: "The loop", cells: ["Reason", "Act", "Observe", "Repeat"].map((label) => ({ label, text: `${label} is one step.` })) }),
  slide(5, "stat", { value: "34%", label: "absolute gain on ALFWorld", context: "over imitation learning baselines" }),
  slide(6, "quote", { quote: "Reasoning traces help the model induce and update plans.", attribution: "Yao et al., 2022" }),
  slide(7, "comparison", { heading: "CoT vs ReAct", left: { label: "CoT", text: "Reasons alone." }, right: { label: "ReAct", text: "Grounds each step." } }, { take: "Grounding wins on facts." }),
  slide(8, "figure", { heading: "The benchmark", caption: "Accuracy by model size." }, { figureImageId: 1 }),
  slide(9, "closing", { cta: "Would you let your agent grade itself?", credits: "Source: Yao et al., 2022" }),
];

describe("stills stay the same", () => {
  let figure = "";
  beforeAll(async () => {
    mkdirSync(outDir, { recursive: true });
    figure = join(outDir, "figure.png");
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: { r: 200, g: 220, b: 240 } } }).png().toFile(figure);
    await getBundle();
  }, 180_000);

  it("renders every layout exactly as recorded", async () => {
    const rendered = await renderSlides({
      slides: SLIDES, kit: { ...DEFAULT_KIT, handles: ["@yujian"] }, preset: "carousel-4x5", outDir, scale: 0.4,
      resolveImage: () => figure, resolveAsset: (id) => { throw new Error(`no asset ${id}`); },
    });
    for (const r of rendered) {
      const fixture = join(FIXTURES, `${SLIDES.find((s) => s.n === r.n)!.layout}.png`);
      if (process.env.RECORD_STILLS || !existsSync(fixture)) writeFileSync(fixture, readFileSync(r.path));
      const [a, b] = await Promise.all([r.path, fixture].map((p) => sharp(p).raw().toBuffer()));
      expect(a.equals(b), `${fixture} differs`).toBe(true);
    }
  }, 180_000);
});
