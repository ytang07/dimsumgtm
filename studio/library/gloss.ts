import type { ModelProvider } from "../../server/providers/types";
import type { Passage } from "../types";

// Kana and CJK ideographs: a passage Yujian may need translated to check a claim against.
export const needsGloss = (text: string) => /[぀-ヿ一-鿿]/.test(text);

export async function glossPassage(provider: ModelProvider, passage: Passage): Promise<string> {
  const res = await provider.generate({
    system: "Translate the passage into plain English. Keep every number, name and term exactly. Reply with the translation only.",
    messages: [{ role: "user", content: [{ type: "text", text: passage.text }] }],
    tools: [],
    maxTokens: 2000,
  });
  const text = res.text?.trim();
  if (!text) throw new Error("The model didn't return a translation.");
  return text;
}
