import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { getBundle, renderInfographic } from "../../studio/create/render";
import { DEFAULT_KIT } from "../../studio/style/store";
import type { Infographic } from "../../studio/types";

const outDir = join(tmpdir(), "studio-infographic-test");
const noAssets = (id: number): string => {
  throw new Error(`unexpected asset ${id}`);
};
const pt = (label: string, text: string) => ({ label, text, claims: [] });
const three: Infographic = {
  title: "ReAct doesn't beat chain-of-thought everywhere",
  subtitle: "What the benchmarks actually say",
  points: [
    pt("Fact checking", "On FEVER, ReAct scores 60.9 against 56.3 for chain-of-thought, because every claim is checked against retrieved evidence."),
    pt("Multi-hop", "On HotPotQA, chain-of-thought edges ahead, 29.4 to 27.4: long internal reasoning helps when answers span documents."),
    pt("Decision making", "In ALFWorld, ReAct gains 34% absolute over imitation learning, by planning and checking each action."),
  ],
  stat: { value: "34%", label: "absolute gain on ALFWorld", claims: [] },
  take: null,
  credits: "Sources: ReAct — Yao, Zhao, Yu",
  issues: [],
};
const short: Infographic = { ...three, title: "ReAct", subtitle: null, stat: null, points: [pt("A", "Short."), pt("B", "Short."), pt("C", "Short.")] };
const four: Infographic = { ...three, stat: null, take: "Pick the method per task.", points: [...three.points, pt("Cost", "ReAct makes more tool calls per answer, so it is slower and costs more to run.")] };

describe("renderInfographic", () => {
  beforeAll(async () => {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    await getBundle();
  }, 180_000);

  it("renders 3 and 4 points at 4:5 and 3:4 without overflow", async () => {
    for (const [info, name] of [[three, "three"], [four, "four"]] as const) {
      for (const preset of ["carousel-4x5", "carousel-3x4"] as const) {
        const r = await renderInfographic({ info, kit: { ...DEFAULT_KIT, handles: ["@yujian"] }, preset, outDir: join(outDir, name), resolveAsset: noAssets });
        expect(r.path).toBe(join(outDir, name, `${preset}-infographic.png`));
        expect(await sharp(r.path).metadata()).toMatchObject(preset === "carousel-4x5" ? { width: 1080, height: 1350 } : { width: 1080, height: 1440 });
        expect(r.fit.overflow, `${name} ${preset}`).toEqual([]);
        expect(r.fit.contentShare).toBeGreaterThanOrEqual(0.6);
      }
    }
  }, 300_000);

  it("keeps room for the points when there's a stat and a take (a real run's page)", async () => {
    const real: Infographic = {
      title: "Tool access isn’t an agent strategy.", subtitle: null, credits: "Sources: ReAct: Synergizing Reasoning and Acting in Language Models — Shunyu Yao, Jeffrey Zhao, Dian Yu et al.", issues: [],
      points: [pt("Close the loop", "ReAct adjusts plans through reasoning, actions, and feedback."), pt("Reason selectively", "Sparse thoughts decompose goals, track progress, choose subgoals."), pt("Expect breakdowns", "ReAct’s pitfalls: loops, reasoning errors, and uninformative searches.")],
      stat: { value: "71%", label: "ReAct’s best-trial average success on ALFWorld", claims: [] },
      take: "My priority: reassessment over more tool calls. Where should your agent pause to rethink its plan?",
    };
    for (const preset of ["carousel-4x5", "carousel-3x4"] as const) {
      const r = await renderInfographic({ info: real, kit: { ...DEFAULT_KIT, handles: ["@yujian"] }, preset, outDir: join(outDir, "real"), resolveAsset: noAssets });
      expect(r.fit.overflow, preset).toEqual([]);
    }
  }, 300_000);

  it("reports that short points leave room for a take", async () => {
    const r = await renderInfographic({ info: short, kit: DEFAULT_KIT, preset: "carousel-4x5", outDir, scale: 0.4, resolveAsset: noAssets });
    expect(r.fit.contentShare).toBeLessThan(0.6);
    expect(await sharp(r.path).metadata()).toMatchObject({ width: 432, height: 540 });
  }, 180_000);
});
