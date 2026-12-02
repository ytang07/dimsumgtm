import { describe, expect, it } from "vitest";
import { xLength } from "../../server/publish/limits";
import { fitX, scriptCaption } from "../../studio/create/caption";

const project: any = { title: "Clusters", chosenAngle: { hook: "The unit of innovation is the system.", audience: "a", argument: "b", slideCount: 3 } };
const diagram: any = {
  n: 2, title: "Memory", hook: "I want throughput and interactivity.", answer: "Capacity and latency are solved together.",
  steps: [{ caption: "HBM is slow" }, { caption: "SRAM is small" }],
  narration: { intro: "Intro line.", steps: ["HBM chips hit bottlenecks.", "", "A shared pool fixes it."], outro: "", edited: [], notes: [] },
};
const piece = (kind: string, diagramN: number | null = null): any => ({ kind, diagramN });

describe("captions from the script", () => {
  it("uses a diagram's hook, its voiceover lines and its takeaway", () => {
    const c = scriptCaption(project, piece("video", 2), { slides: [], infographic: null, diagrams: [diagram] });
    expect(c.caption).toBe("I want throughput and interactivity.\n\nHBM chips hit bottlenecks.\n\nA shared pool fixes it.\n\nCapacity and latency are solved together.");
    expect(c.xCaption).toBe("I want throughput and interactivity.");
  });

  it("lists a carousel's slide headings under the hook, and an infographic's points under its title", () => {
    const slides: any[] = [
      { n: 1, layout: "cover", slots: { hook: "The unit of innovation is the system." } },
      { n: 2, layout: "point", slots: { heading: "Power delivery matters" } },
      { n: 3, layout: "point", slots: { heading: "Cooling too" } },
    ];
    expect(scriptCaption(project, piece("carousel"), { slides, infographic: null, diagrams: [] }).caption).toBe(
      "The unit of innovation is the system.\n\n→ Power delivery matters\n→ Cooling too",
    );
    const infographic: any = { title: "Three shifts", subtitle: null, points: [{ label: "Power", text: "lower volts" }, { label: "Memory", text: "shared pool" }], stat: null, take: "Co-design wins." };
    const i = scriptCaption(project, piece("infographic"), { slides: [], infographic, diagrams: [] });
    expect(i.caption).toBe("Three shifts\n\n→ Power: lower volts\n→ Memory: shared pool\n\nCo-design wins.");
    expect(i.xCaption).toBe("Three shifts");
  });

  it("keeps long captions under 2,000 characters by dropping middle paragraphs, never the takeaway", () => {
    const long = { ...diagram, narration: { ...diagram.narration, steps: Array.from({ length: 12 }, (_, k) => `Step ${k} ${"word ".repeat(40)}`) } };
    const c = scriptCaption(project, piece("gif", 2), { slides: [], infographic: null, diagrams: [long] });
    expect([...c.caption].length).toBeLessThanOrEqual(2000);
    expect(c.caption.startsWith("I want throughput")).toBe(true);
    expect(c.caption.endsWith("Capacity and latency are solved together.")).toBe(true);
  });

  it("fits X by whole sentences, else whole words", () => {
    const s = "First sentence here. " + "Second one is long ".repeat(20) + ".";
    expect(fitX(s)).toBe("First sentence here.");
    const w = fitX("word ".repeat(100));
    expect(xLength(w)).toBeLessThanOrEqual(280);
    expect(w.endsWith("word…")).toBe(true);
  });
});
