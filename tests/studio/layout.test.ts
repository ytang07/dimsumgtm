import { postFields } from "../helpers/diagram";
import { describe, expect, it } from "vitest";
import { diagramArea, layoutDiagram } from "../../studio/create/layout";
import type { Diagram, DNode } from "../../studio/types";

const node = (id: string, label = id, group: string | null = null): DNode => ({ id, label, kind: "process", group, passageIds: [] });
const diagram = (nodes: DNode[], edges: [string, string][], groups: { id: string; label: string }[] = []): Diagram => ({
  ...postFields, n: 1, title: "D", sourceImageId: null, nodes, edges: edges.map(([from, to]) => ({ from, to, label: null })), groups, steps: [], issues: [],
});
const inside = (r: { x: number; y: number; w: number; h: number }, a: { x: number; y: number; w: number; h: number }) =>
  r.x >= a.x - 0.5 && r.y >= a.y - 0.5 && r.x + r.w <= a.x + a.w + 0.5 && r.y + r.h <= a.y + a.h + 0.5;

describe("layoutDiagram", () => {
  it("lays a short chain top to bottom, grown to fill the frame, inside the diagram area", async () => {
    const size = { width: 1080, height: 1920 };
    const laid = await layoutDiagram(diagram(["Question", "Thought", "Action", "Answer"].map((l) => node(l)), [["Question", "Thought"], ["Thought", "Action"], ["Action", "Answer"]]), size);
    expect(laid.scale).toBeGreaterThan(1);
    expect(laid.scale).toBeLessThanOrEqual(1.8);
    expect(laid.dense).toBe(false);
    const area = diagramArea(size);
    for (const n of laid.nodes) expect(inside(n, area), n.id).toBe(true);
    const ys = laid.nodes.map((n) => n.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(laid.edges).toHaveLength(3);
    for (const e of laid.edges) expect(e.points.length).toBeGreaterThanOrEqual(2);
  });

  it("fits six branches under one box at 4:5 without becoming dense", async () => {
    const kids = ["Search", "Lookup", "Finish", "Calc", "Read", "Ask"].map((l) => node(l));
    const laid = await layoutDiagram(diagram([node("Agent"), ...kids], kids.map((k) => ["Agent", k.id])), { width: 1080, height: 1350 });
    expect(laid.dense).toBe(false);
    for (const n of laid.nodes) expect(inside(n, diagramArea({ width: 1080, height: 1350 }))).toBe(true);
  });

  it("marks a wide graph of long labels as too dense at 4:5", async () => {
    const layer = (k: number) => Array.from({ length: 4 }, (_, i) => node(`n${k}${i}`, `A rather long label number ${k}${i}`));
    const [a, b, c] = [layer(0), layer(1), layer(2)];
    const edges = [...a.flatMap((x) => b.map((y): [string, string] => [x.id, y.id])), ...b.flatMap((x) => c.map((y): [string, string] => [x.id, y.id]))];
    const laid = await layoutDiagram(diagram([...a, ...b, ...c], edges), { width: 1080, height: 1350 });
    expect(laid.dense).toBe(true);
    // Flagged as too dense, but still drawn whole: smaller than the readable minimum rather than clipped.
    expect(laid.font * laid.scale).toBeLessThan(22);
    const area = diagramArea({ width: 1080, height: 1350 });
    for (const n of laid.nodes) expect(inside(n, area), n.id).toBe(true);
  });

  it("draws groups around their boxes", async () => {
    const d = diagram([node("Thought", "Thought", "agent"), node("Action", "Action", "agent"), node("Env", "Environment")], [["Thought", "Action"], ["Action", "Env"]], [{ id: "agent", label: "The agent" }]);
    const laid = await layoutDiagram(d, { width: 1080, height: 1440 });
    const g = laid.groups.find((x) => x.id === "agent")!;
    for (const id of ["Thought", "Action"]) expect(inside(laid.nodes.find((n) => n.id === id)!, g)).toBe(true);
    expect(inside(laid.nodes.find((n) => n.id === "Env")!, g)).toBe(false);
  });

  it("is deterministic", async () => {
    const d = diagram(["A", "B", "C"].map((l) => node(l)), [["A", "B"], ["A", "C"]]);
    expect(await layoutDiagram(d, { width: 1080, height: 1350 })).toEqual(await layoutDiagram(d, { width: 1080, height: 1350 }));
  });
});

describe("density at every video size", () => {
  it("a tall chain fits 9:16 but is too dense at 4:5", async () => {
    const chain = Array.from({ length: 9 }, (_, i) => node(`s${i}`, `Step number ${i} of the long pipeline`));
    const d = diagram(chain, chain.slice(1).map((n, i): [string, string] => [chain[i].id, n.id]));
    expect((await layoutDiagram(d, { width: 1080, height: 1920 })).dense).toBe(false);
    expect((await layoutDiagram(d, { width: 1080, height: 1350 })).dense).toBe(true);
  });
});
