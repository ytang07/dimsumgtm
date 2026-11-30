import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LAYOUTS } from "../../studio/templates/layouts";
import { PRESETS } from "../../studio/create/presets";

describe("layouts", () => {
  it("only theme.ts holds color literals", () => {
    const files = globSync("studio/templates/**/*.{ts,tsx}").filter((f) => !f.endsWith("theme.ts"));
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(readFileSync(f, "utf8"), f).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i);
  });

  it("validates slots", () => {
    expect(LAYOUTS.list.slots.safeParse({ heading: "x", items: ["a"] }).success).toBe(false);
    expect(LAYOUTS.list.slots.safeParse({ heading: "x", items: ["a", "b"] }).success).toBe(false);
    expect(LAYOUTS.list.slots.safeParse({ heading: "x", items: ["a", "b", "c"] }).success).toBe(true);
    expect(LAYOUTS.list.slots.safeParse({ heading: "x", items: ["a", "b", "c", "d"] }).success).toBe(false);
    const cell = { label: "L", text: "t" };
    expect(LAYOUTS.grid.slots.safeParse({ heading: "x", cells: [cell, cell, cell, cell] }).success).toBe(true);
    expect(LAYOUTS.grid.slots.safeParse({ heading: "x", cells: [cell, cell, cell] }).success).toBe(false);
    expect(LAYOUTS.grid.factual).toBe(true);
    expect(LAYOUTS.comparison.slots.safeParse({ heading: "x", left: { label: "A", text: "a" }, right: { label: "B" } }).success).toBe(false);
    expect(LAYOUTS.figure.slots.safeParse({ caption: "c" }).success).toBe(true);
  });

  it("marks figure and non-factual layouts", () => {
    expect(LAYOUTS.figure.needsFigure).toBe(true);
    expect(LAYOUTS.point.needsFigure).toBe(false);
    expect([LAYOUTS.cover.factual, LAYOUTS.closing.factual, LAYOUTS.stat.factual]).toEqual([false, false, true]);
  });

  it("has the preset sizes", () => {
    expect(PRESETS).toMatchObject({
      "carousel-4x5": { width: 1080, height: 1350, pdf: true },
      square: { width: 1080, height: 1080, pdf: true },
      landscape: { width: 1600, height: 900, pdf: false },
    });
  });
});
