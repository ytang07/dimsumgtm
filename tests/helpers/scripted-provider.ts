import type { GenerateRequest, GenerateResult, ModelProvider, ToolCall } from "../../server/providers/types";

// Each turn is either a list of tool calls (built from the request so far) or plain text.
export type Turn = ((req: GenerateRequest) => ToolCall[] | string) | ToolCall[] | string;

export function scriptedProvider(turns: Turn[]): ModelProvider & { requests: GenerateRequest[] } {
  const requests: GenerateRequest[] = [];
  let i = 0;
  return {
    requests,
    async generate(req): Promise<GenerateResult> {
      requests.push(structuredClone(req));
      const turn = turns[Math.min(i++, turns.length - 1)];
      const value = typeof turn === "function" ? turn(req) : turn;
      if (typeof value === "string") return { text: value, toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 }, stop: "end" };
      return { toolCalls: value, usage: { inputTokens: 10, outputTokens: 2 }, stop: "tool_use" };
    },
  };
}

let n = 0;
export const call = (name: string, args: unknown = {}): ToolCall => ({ id: `c${++n}`, name, args });

// Finds the ref for a control by name in the latest read_page result.
export function refFor(req: GenerateRequest, name: string): string {
  for (let i = req.messages.length - 1; i >= 0; i--) {
    const m = req.messages[i];
    if (m.role !== "tool") continue;
    for (const r of m.results) {
      for (const p of r.content) {
        if (p.type !== "text") continue;
        const match = new RegExp(`\\[(e\\d+)\\] \\w+ "${name}"`).exec(p.text);
        if (match) return match[1];
      }
    }
  }
  throw new Error(`no ref for ${name}`);
}
