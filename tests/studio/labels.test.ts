import { postFields } from "../helpers/diagram";
import { describe, expect, it } from "vitest";
import { checkLabels, labelFound } from "../../studio/create/labels";
import type { Diagram, Passage } from "../../studio/types";

const node = (id: string, label: string, passageIds: number[] = []) => ({ id, label, kind: "process" as const, group: null, passageIds });

describe("labelFound", () => {
  it("ignores case, punctuation, plurals and small words", () => {
    expect(labelFound("Reasoning traces", "the model writes a reasoning trace")).toBe(true);
    expect(labelFound("LLM", "We prompt the LLM.")).toBe(true);
    expect(labelFound("Tool calls", "each tool call returns")).toBe(true);
    expect(labelFound("Policies", "the policy network")).toBe(true);
    expect(labelFound("Planner module", "Thought / Action / Observation")).toBe(false);
  });
});

describe("checkLabels", () => {
  const passages = new Map<number, Passage>([[7, { id: 7, sourceId: 1, n: 1, section: null, text: "The environment returns an observation after every action." }]]);
  const d: Diagram = {
    ...postFields, n: 1, title: "ReAct", sourceImageId: 3, groups: [], edges: [], steps: [], issues: [],
    nodes: [node("t", "Thought"), node("a", "Action"), node("o", "Observation", [7]), node("e", "Environment"), node("p", "Planner module")],
  };
  it("names every label found in neither the figure nor the text", () => {
    expect(checkLabels(d, { figureText: "Figure 1: Thought, Action and Observation steps.", passages })).toEqual(["Not in the figure or text: Planner module"]);
  });
  it("checks an invented flow against the text only", () => {
    expect(checkLabels({ ...d, sourceImageId: null }, { figureText: "", passages })).toEqual([
      "Not in the figure or text: Thought",
      "Not in the figure or text: Planner module",
    ]);
  });
});
