import { z } from "zod";
import { xLength } from "../../server/publish/limits";
import type { ModelProvider } from "../../server/providers/types";
import type { Rule } from "../style/store";
import type { Diagram, Infographic, Project, Slide } from "../types";
import type { StudioPiece } from "./pieces";
import { callTool, rulesText, zodProblem } from "./tool";
import { slotText } from "./trace";

export interface GeneratedCaption { caption: string; xCaption: string }

const X_LIMIT = 280;
const MAIN_LIMIT = 2200;

const Args = z.object({ caption: z.string().trim().min(1), xCaption: z.string().trim().min(1) });

const TOOL = {
  name: "write_caption",
  description: "Write the post caption for this piece, and a short version for X.",
  parameters: {
    type: "object",
    properties: {
      caption: { type: "string", description: `The caption for the sites the piece was made for. Under ${MAIN_LIMIT} characters.` },
      xCaption: { type: "string", description: `A short caption for X, at most ${X_LIMIT} characters with links counted as 23.` },
    },
    required: ["caption", "xCaption"],
  },
};

// What the piece itself says, so the caption is about this piece and not only the project.
export function pieceContent(piece: StudioPiece, content: { slides: Slide[]; infographic: Infographic | null; diagrams: Diagram[] }): string {
  if (piece.kind === "carousel") return content.slides.map((s) => `Slide ${s.n}: ${slotText(s.slots).replace(/\n/g, " / ")}`).join("\n");
  if (piece.kind === "infographic") {
    const i = content.infographic;
    if (!i) return "(the infographic's text isn't available)";
    return [i.title, i.subtitle, ...i.points.map((p) => `- ${p.label}: ${p.text}`), i.stat && `Stat: ${i.stat.value} ${i.stat.label}`, i.take && `Take: ${i.take}`].filter(Boolean).join("\n");
  }
  const d = content.diagrams.find((x) => x.n === piece.diagramN) ?? content.diagrams[0];
  if (!d) return "(the diagram's text isn't available)";
  const said = [d.narration.intro, ...d.narration.steps, d.narration.outro].filter((s) => s.trim());
  return [
    `Diagram: ${d.title}`,
    `Why it matters: ${d.hook}`,
    `What it shows: ${d.answer}`,
    "Steps:",
    ...d.steps.map((s, i) => `${i + 1}. ${s.caption}`),
    ...(said.length && piece.kind === "video" ? ["Voiceover:", ...said] : []),
  ].join("\n");
}

const FORM: Record<StudioPiece["kind"], string> = {
  carousel: "an image carousel",
  infographic: "a one-page infographic image",
  video: "a short animated video of a diagram",
  gif: "an animated GIF of a diagram, with no sound",
  slides: "a carousel of a diagram's build-up, one step per image",
};

/** Asks the project's model for a caption for one piece, in Yujian's style, plus a version that fits X. */
export async function writeCaption(provider: ModelProvider, project: Project, piece: StudioPiece, content: string, rules: Rule[]): Promise<GeneratedCaption> {
  const sites = piece.platforms.filter((p) => p.inPublish).map((p) => p.name);
  const system = [
    "You write social post captions for Yujian, in English.",
    "The caption goes with a finished piece of media. It makes people want to look at the piece and says what they'll get from it. It doesn't describe the image or video frame by frame.",
    "Use only what the piece and the angle say. Don't invent numbers, names or claims.",
    "Plain sentences, no hashtag walls. At most three hashtags, at the end, only if they help people find it.",
    "Yujian's style rules:",
    rulesText(rules),
  ].join("\n");
  const user = [
    `Project: ${project.title}`,
    project.chosenAngle ? `Angle: ${project.chosenAngle.hook} (for ${project.chosenAngle.audience}). ${project.chosenAngle.argument}` : "",
    `The piece is ${FORM[piece.kind]}, ${piece.width}×${piece.height} (${piece.ratio}).`,
    `It was made for: ${sites.length ? sites.join(", ") : piece.platforms.map((p) => p.name).join(", ") || "any site"}.`,
    "",
    "What the piece says:",
    content,
    "",
    "Write the caption and the short X version.",
  ].filter((l) => l !== "").join("\n");
  return callTool(provider, {
    system,
    user,
    tool: TOOL,
    maxTokens: 1500,
    failure: "Couldn't get a caption from the model",
    parse: (args) => {
      const r = Args.safeParse(args);
      if (!r.success) return { ok: false, error: zodProblem(r.error) };
      if (xLength(r.data.xCaption) > X_LIMIT) return { ok: false, error: `xCaption is ${xLength(r.data.xCaption)} characters; X allows ${X_LIMIT}` };
      if ([...r.data.caption].length > MAIN_LIMIT) return { ok: false, error: `caption is over ${MAIN_LIMIT} characters` };
      return { ok: true, value: r.data };
    },
  });
}
