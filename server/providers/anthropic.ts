import Anthropic from "@anthropic-ai/sdk";
import type { GenerateRequest, GenerateResult, Message, ModelProvider, Part, StopReason } from "./types";

export interface AnthropicLike {
  messages: { create(params: any): Promise<any> };
}

function part(p: Part) {
  return p.type === "text"
    ? { type: "text", text: p.text }
    : { type: "image", source: { type: "base64", media_type: p.mediaType, data: p.base64 } };
}

function toAnthropic(m: Message) {
  if (m.role === "tool") {
    return {
      role: "user",
      content: m.results.map((r) => ({
        type: "tool_result",
        tool_use_id: r.callId,
        content: r.content.map(part),
        is_error: r.isError ?? false,
      })),
    };
  }
  const content: unknown[] = m.content.map(part);
  if (m.role === "assistant") {
    for (const c of m.toolCalls ?? []) content.push({ type: "tool_use", id: c.id, name: c.name, input: c.args ?? {} });
  }
  return { role: m.role, content };
}

const STOP: Record<string, StopReason> = { tool_use: "tool_use", max_tokens: "max_tokens" };

export function createAnthropicProvider(opts: { apiKey: string; model: string; client?: AnthropicLike }): ModelProvider {
  const client: AnthropicLike = opts.client ?? (new Anthropic({ apiKey: opts.apiKey }) as unknown as AnthropicLike);
  return {
    async generate(req: GenerateRequest): Promise<GenerateResult> {
      const res = await client.messages.create({
        model: opts.model,
        system: req.system,
        max_tokens: req.maxTokens,
        messages: req.messages.map(toAnthropic),
        tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
        ...(req.forceTool ? { tool_choice: { type: "tool", name: req.forceTool } } : {}),
      });
      const text = res.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("\n");
      return {
        text: text || undefined,
        toolCalls: res.content
          .filter((b: any) => b.type === "tool_use")
          .map((b: any) => ({ id: b.id, name: b.name, args: b.input })),
        usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 },
        stop: STOP[res.stop_reason] ?? "end",
      };
    },
  };
}
