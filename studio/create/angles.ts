import { z } from "zod";
import type { ModelProvider } from "../../server/providers/types";
import type { Rule, StudioSettings } from "../style/store";
import type { Angle } from "../types";
import { callTool, rulesText, zodProblem } from "./tool";

const Args = z.object({
  angles: z
    .array(z.object({ hook: z.string().trim().min(1), audience: z.string().trim().min(1), argument: z.string().trim().min(1), slideCount: z.number() }))
    .length(3),
});

const TOOL = {
  name: "propose_angles",
  description: "Propose exactly three angles for a carousel built from these sources.",
  parameters: {
    type: "object",
    properties: {
      angles: {
        type: "array",
        minItems: 3,
        maxItems: 3,
        items: {
          type: "object",
          properties: {
            hook: { type: "string", description: "The hook line for the cover." },
            audience: { type: "string", description: "Who it's for." },
            argument: { type: "string", description: "What the carousel would argue, in 2-3 lines." },
            slideCount: { type: "number", description: "Likely number of slides, cover and closing included." },
          },
          required: ["hook", "audience", "argument", "slideCount"],
        },
      },
    },
    required: ["angles"],
  },
};

export async function proposeAngles(
  provider: ModelProvider,
  ctx: { sourceText: string; rules: Rule[]; settings: StudioSettings },
  feedback?: { comment: string; previous: Angle[] },
): Promise<Angle[]> {
  const { min, max } = ctx.settings.slideCount;
  const system = [
    "You help Yujian turn sources into a LinkedIn carousel in English.",
    "Read the sources and find the strongest ideas and how the sources relate: where they agree, where they contrast, and how Yujian's own posts build on the others.",
    "Then propose three distinct angles. Each has a hook line, who it's for, what the carousel would argue in 2-3 lines, and its likely slide count.",
    `Slide counts are between ${min} and ${max}, cover and closing included.`,
    "Only propose what the sources can support.",
    "Yujian's style rules:",
    rulesText(ctx.rules),
  ].join("\n");
  const ask = feedback
    ? [
        "Angles you proposed before:",
        ...feedback.previous.map((a, i) => `${i + 1}. ${a.hook} (for ${a.audience}): ${a.argument}`),
        "",
        `Yujian's feedback: ${feedback.comment}`,
        "Propose three new angles that answer this feedback.",
      ].join("\n")
    : "Propose three angles.";
  return callTool(provider, {
    system,
    user: `Sources:\n\n${ctx.sourceText}\n\n${ask}`,
    tool: TOOL,
    maxTokens: 2000,
    failure: "Couldn't get three angles from the model",
    parse: (args) => {
      const r = Args.safeParse(args);
      if (!r.success) return { ok: false, error: zodProblem(r.error) };
      return { ok: true, value: r.data.angles.map((a) => ({ ...a, slideCount: Math.min(max, Math.max(min, Math.round(a.slideCount))) })) };
    },
  });
}
