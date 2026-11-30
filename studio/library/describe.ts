import { readFileSync } from "node:fs";
import sharp from "sharp";
import { z } from "zod";
import type { ModelProvider, Part } from "../../server/providers/types";
import type { SourceImage } from "../types";
import { zodProblem } from "../create/tool";

const BATCH = 6;
const MAX_WIDTH = 1600;

const Args = z.object({ images: z.array(z.object({ imageId: z.number(), description: z.string(), slideWorthy: z.boolean() })) });

const TOOL = {
  name: "describe_images",
  description: "Describe each image so a writer who can't see it knows what it shows and whether it belongs on a slide.",
  parameters: {
    type: "object",
    properties: {
      images: {
        type: "array",
        items: {
          type: "object",
          properties: { imageId: { type: "number" }, description: { type: "string" }, slideWorthy: { type: "boolean" } },
          required: ["imageId", "description", "slideWorthy"],
        },
      },
    },
    required: ["images"],
  },
};

async function pngPart(path: string): Promise<Part> {
  let img = sharp(readFileSync(path));
  const { width } = await img.metadata();
  if (width && width > MAX_WIDTH) img = img.resize({ width: MAX_WIDTH });
  return { type: "image", mediaType: "image/png", base64: (await img.png().toBuffer()).toString("base64") };
}

export async function describeImages(provider: ModelProvider, images: SourceImage[], sourceTitle: string): Promise<Map<number, { description: string; slideWorthy: boolean }>> {
  const out = new Map<number, { description: string; slideWorthy: boolean }>();
  for (let i = 0; i < images.length; i += BATCH) {
    const batch = images.slice(i, i + BATCH);
    const ids = new Set(batch.map((b) => b.id));
    const content: Part[] = [
      {
        type: "text",
        text:
          `These images come from "${sourceTitle}". For each, give one or two plain sentences on what it shows, and whether it is worth putting on a slide ` +
          "(a chart, diagram or photo that carries meaning, not a logo, icon, avatar or decoration).",
      },
    ];
    let sent = 0;
    for (const img of batch) {
      try {
        content.push({ type: "text", text: `Image ${img.id}${img.caption ? ` (caption: ${img.caption})` : ""}:` }, await pngPart(img.path));
        sent++;
      } catch {
        ids.delete(img.id); // unreadable file: skip it, describe the rest
      }
    }
    if (!sent) continue;
    const messages = [{ role: "user" as const, content }];
    let parsed: z.infer<typeof Args> | null = null;
    let problem = "";
    for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
      const turn = problem ? [...messages, { role: "user" as const, content: [{ type: "text" as const, text: `Your last answer was invalid: ${problem}. Call describe_images again.` }] }] : messages;
      const res = await provider.generate({ system: "You describe images for a content writer.", messages: turn, tools: [TOOL], maxTokens: 2000, forceTool: TOOL.name });
      const r = Args.safeParse(res.toolCalls.find((c) => c.name === TOOL.name)?.args);
      if (r.success) parsed = r.data;
      else problem = zodProblem(r.error);
    }
    if (!parsed) throw new Error(`Couldn't describe the images: ${problem}`);
    for (const d of parsed.images) if (ids.has(d.imageId)) out.set(d.imageId, { description: d.description, slideWorthy: d.slideWorthy });
  }
  return out;
}
