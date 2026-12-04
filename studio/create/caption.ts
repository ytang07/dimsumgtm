import { z } from "zod";
import { appendHashtags, normalizeHashtags, type HashtagSuggestions } from "../../server/publish/hashtags";
import { xLength } from "../../server/publish/limits";
import type { ModelProvider } from "../../server/providers/types";
import type { Rule } from "../style/store";
import type { Diagram, Infographic, Project, Slide } from "../types";
import type { StudioPiece } from "./pieces";
import { callTool, rulesText, zodProblem } from "./tool";
import { headingOf, slotText } from "./trace";

export interface GeneratedCaption { caption: string; xCaption: string }

const X_LIMIT = 280;
const MAIN_LIMIT = 2200;

const Tags = z.object({ hashtags: z.array(z.string()).min(1).max(3), xHashtags: z.array(z.string()).min(1).max(2) });
const Args = z.object({ caption: z.string().trim().min(1), xCaption: z.string().trim().min(1), ...Tags.partial().shape });
const TAG_PROPERTIES = {
  hashtags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3, description: "Two or three relevant, specific discovery hashtags, with #. Keep them out of caption." },
  xHashtags: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 2, description: "One or two of the most relevant hashtags for X, with #. Keep them out of xCaption and reserve room within 280 characters." },
};
const HASHTAG_STYLE = "Suggest relevant, specific hashtags grounded in the piece's subject and audience, not generic trending tags. Use two or three for the main caption and one or two for X. Return hashtags separately; do not also put them in the caption text.";

const TOOL = {
  name: "write_caption",
  description: "Write the post caption for this piece, and a short version for X.",
  parameters: {
    type: "object",
    properties: {
      caption: { type: "string", description: `The caption for the sites the piece was made for. Under ${MAIN_LIMIT} characters INCLUDING suggested hashtags.` },
      xCaption: { type: "string", description: `A short caption for X, at most ${X_LIMIT} characters INCLUDING the suggested hashtags, with links counted as 23.` },
      ...TAG_PROPERTIES,
    },
    required: ["caption", "xCaption", "hashtags", "xHashtags"],
  },
};

// What the piece itself says, so the caption is about this piece and not only the project.
export function pieceContent(piece: StudioPiece, content: PieceText): string {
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
    ...(said.length ? ["What Yujian says over it (his own words; draw on them):", ...said] : []),
  ].join("\n");
}

export interface PieceText { slides: Slide[]; infographic: Infographic | null; diagrams: Diagram[] }

// Cuts text to fit X: whole sentences if they fit, else whole words with an ellipsis.
export function fitX(text: string, limit = X_LIMIT): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (xLength(t) <= limit) return t;
  const sentences = t.match(/[^.!?]+[.!?]+["')\]]*\s*/g) ?? [];
  let out = "";
  for (const s of sentences) {
    if (xLength((out + s).trim()) > limit) break;
    out += s;
  }
  if (out.trim()) return out.trim();
  const words = t.split(" ");
  out = "";
  for (const w of words) {
    if (xLength(`${out} ${w}…`.trim()) > limit) break;
    out = `${out} ${w}`.trim();
  }
  return `${out}…`;
}

const MAX_SCRIPT_CAPTION = 2000;

/** A caption taken from the piece's own script, with no model call: the voiceover for a diagram, the slide headings for a carousel. */
export function scriptCaption(project: Project, piece: StudioPiece | undefined, text: PieceText): GeneratedCaption {
  const hook = project.chosenAngle?.hook ?? project.title;
  let paras: string[] = [hook];
  let closing: string | null = null;
  let short = hook;
  if (piece?.kind === "carousel") {
    const heads = text.slides.map(headingOf).map((h) => h.trim()).filter((h, i, all) => h && h !== hook && all.indexOf(h) === i);
    paras = [hook, heads.map((h) => `→ ${h}`).join("\n")].filter(Boolean);
  } else if (piece?.kind === "infographic" && text.infographic) {
    const i = text.infographic;
    paras = [i.title, i.subtitle ?? "", i.points.map((p) => `→ ${p.label}: ${p.text}`).join("\n"), i.take ?? ""].filter((x) => x.trim());
    short = i.title;
  } else if (piece && piece.kind !== "infographic") {
    const d = text.diagrams.find((x) => x.n === piece.diagramN) ?? text.diagrams[0];
    if (d) {
      const said = d.narration.steps.map((x) => x.trim()).filter(Boolean);
      paras = [d.hook, ...(said.length ? said : d.steps.map((x) => x.caption.trim()).filter(Boolean))];
      closing = d.answer.trim() || null;
      short = d.hook;
    }
  }
  // Drop middle paragraphs until it fits; the opening and the takeaway stay.
  const join = () => [...paras, ...(closing ? [closing] : [])].join("\n\n");
  while ([...join()].length > MAX_SCRIPT_CAPTION && paras.length > 1) paras.pop();
  return { caption: join(), xCaption: fitX(short) };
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
    "Write a full caption: an opening line that stops the scroll, then 3-5 short paragraphs that carry the argument in Yujian's first-person voice, then a closing takeaway or question. Aim for 120-250 words. Keep the voiceover's wording where it's good.",
    "Use only what the piece and the angle say. Don't invent numbers, names or claims.",
    "Plain sentences, no hashtag walls.",
    HASHTAG_STYLE,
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
      for (const tags of [r.data.hashtags, r.data.xHashtags]) {
        if (tags && !normalizeHashtags(tags).length) return { ok: false, error: "Supply valid relevant hashtags" };
      }
      return { ok: true, value: {
        caption: appendHashtags(r.data.caption, r.data.hashtags ?? []),
        xCaption: appendHashtags(r.data.xCaption, r.data.xHashtags ?? [], "x"),
      } };
    },
  });
}

/** Suggest tags for the current wording without replacing the script or user edits. */
export async function suggestHashtags(provider: ModelProvider, project: Project, content: string, captions: GeneratedCaption, rules: Rule[]): Promise<HashtagSuggestions> {
  return callTool(provider, {
    system: [HASHTAG_STYLE, "Keep the existing captions unchanged. Follow these style rules:", rulesText(rules)].join("\n"),
    user: `Project: ${project.title}\nAudience: ${project.chosenAngle?.audience ?? "any"}\nPiece: ${content}\nCurrent caption: ${captions.caption}\nCurrent X caption: ${captions.xCaption}`,
    tool: { name: "suggest_hashtags", description: "Suggest discovery hashtags for the current social draft.", parameters: { type: "object", properties: TAG_PROPERTIES, required: ["hashtags", "xHashtags"] } },
    maxTokens: 400,
    failure: "Couldn't get hashtags from the model",
    parse: (args) => {
      const r = Tags.safeParse(args);
      if (!r.success) return { ok: false, error: zodProblem(r.error) };
      const hashtags = normalizeHashtags(r.data.hashtags);
      const xHashtags = normalizeHashtags(r.data.xHashtags);
      if (!hashtags.length || !xHashtags.length) return { ok: false, error: "Supply valid relevant hashtags for both captions" };
      return { ok: true, value: { hashtags, xHashtags } };
    },
  });
}
