import { z } from "zod";
import type { Db } from "../../server/db/client";
import type { ModelProvider } from "../../server/providers/types";
import { addRule, saveBrand, type Rule, type StudioSettings } from "./store";

export interface Extracted { pieceOnly: string; always: { text: string; replaces: number[] }[]; settings: Partial<StudioSettings> }

const Args = z.object({
  pieceOnly: z.string().default(""),
  always: z.array(z.object({ text: z.string().min(1), replaces: z.array(z.number()).default([]) })).default([]),
  settings: z
    .object({
      maxWordsPerSlide: z.number().int().positive().optional(),
      slideCount: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }).optional(),
      defaultPresets: z.array(z.enum(["carousel-4x5", "square", "landscape"])).optional(),
    })
    .default({}),
});

const TOOL = {
  name: "extract_rules",
  description: "Split Yujian's comment into feedback for this piece only and rules to remember for every piece.",
  parameters: {
    type: "object",
    properties: {
      pieceOnly: { type: "string", description: "What applies to this piece only, as an instruction for the rewrite. Empty if nothing." },
      always: {
        type: "array",
        items: {
          type: "object",
          properties: { text: { type: "string" }, replaces: { type: "array", items: { type: "number" }, description: "Ids of active rules on the same subject that this one replaces." } },
          required: ["text", "replaces"],
        },
      },
      settings: {
        type: "object",
        properties: {
          maxWordsPerSlide: { type: "number" },
          slideCount: { type: "object", properties: { min: { type: "number" }, max: { type: "number" } }, required: ["min", "max"] },
          defaultPresets: { type: "array", items: { type: "string", enum: ["carousel-4x5", "square", "landscape"] } },
        },
      },
    },
    required: ["pieceOnly", "always", "settings"],
  },
};

export async function extractRules(provider: ModelProvider, comment: string, active: Rule[], context: string): Promise<Extracted> {
  const system = [
    "You read a comment Yujian left on a draft and sort it into what applies to this piece only and what is a standing rule for every piece.",
    '"always" is only for what Yujian states as a general preference ("always", "never", "from now on", or a style or format statement not tied to this piece\'s content). Everything else goes in pieceOnly.',
    "Write each rule as a short, self-contained sentence.",
    '"replaces" lists the ids of the active rules on the same subject as the new rule, so the old one is retired.',
    '"settings" is filled only when a rule sets words per slide, slide count or default presets.',
    "Active rules:",
    active.length ? active.map((r) => `[#${r.id}] ${r.text}`).join("\n") : "(none)",
  ].join("\n");
  const base = { role: "user" as const, content: [{ type: "text" as const, text: `${context ? `Context: ${context}\n\n` : ""}Comment:\n${comment}` }] };
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages = problem ? [base, { role: "user" as const, content: [{ type: "text" as const, text: `Your last answer was invalid: ${problem}. Call extract_rules again.` }] }] : [base];
    const res = await provider.generate({ system, messages, tools: [TOOL], maxTokens: 1500, forceTool: TOOL.name });
    const r = Args.safeParse(res.toolCalls.find((c) => c.name === TOOL.name)?.args);
    if (r.success) {
      const { pieceOnly, always, settings } = r.data;
      return { pieceOnly, always, settings };
    }
    problem = r.error.message;
  }
  throw new Error(`Couldn't read the feedback into style rules: ${problem}`);
}

export function applyExtracted(db: Db, extracted: Extracted, from: { projectId: number; checkin: number }): Rule[] {
  const run = db.transaction(() => {
    const added: Rule[] = [];
    for (const item of extracted.always) {
      const rule = addRule(db, item.text, from);
      for (const id of item.replaces) {
        db.prepare("update studio_rules set status = 'replaced', replaced_by = ? where id = ? and status = 'active' and user_id = 'local' and id <> ?").run(rule.id, id, rule.id);
      }
      added.push(rule);
    }
    if (Object.keys(extracted.settings).length) saveBrand(db, { settings: extracted.settings });
    return added;
  });
  return run();
}
