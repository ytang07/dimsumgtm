import OpenAI, { AzureOpenAI } from "openai";
import type { GenerateRequest, GenerateResult, Message, ModelProvider, Part } from "./types";

export interface ResponsesLike {
  responses: { create(body: any): Promise<any> };
}

function inputPart(p: Part) {
  return p.type === "text"
    ? { type: "input_text", text: p.text }
    : { type: "input_image", image_url: `data:${p.mediaType};base64,${p.base64}` };
}

function toItems(m: Message): unknown[] {
  if (m.role === "user") return [{ role: "user", content: m.content.map(inputPart) }];
  if (m.role === "assistant") {
    const items: unknown[] = [];
    const text = m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n");
    if (text) items.push({ role: "assistant", content: text });
    for (const c of m.toolCalls ?? []) {
      items.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.args ?? {}) });
    }
    return items;
  }
  // Function outputs carry text; any screenshots follow as a user message so every model version can see them.
  const items: unknown[] = [];
  const images: Part[] = [];
  for (const r of m.results) {
    const text = r.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n");
    items.push({ type: "function_call_output", call_id: r.callId, output: r.isError ? `ERROR: ${text}` : text });
    images.push(...r.content.filter((p) => p.type === "image"));
  }
  if (images.length) items.push({ role: "user", content: images.map(inputPart) });
  return items;
}

// Azure's v1 API (…/openai/v1) takes the standard OpenAI client with no api-version;
// older resources use the dated API through AzureOpenAI.
export function azureClientKind(endpoint: string): "v1" | "dated" {
  return /\/openai\/v1\/?$/.test(endpoint) ? "v1" : "dated";
}

export function createAzureProvider(opts: {
  apiKey: string;
  endpoint: string;
  apiVersion?: string;
  deployment: string;
  client?: ResponsesLike;
}): ModelProvider {
  const client: ResponsesLike =
    opts.client ??
    ((azureClientKind(opts.endpoint) === "v1"
      ? new OpenAI({ apiKey: opts.apiKey, baseURL: opts.endpoint, defaultHeaders: { "api-key": opts.apiKey } })
      : new AzureOpenAI({
          apiKey: opts.apiKey,
          endpoint: opts.endpoint,
          apiVersion: opts.apiVersion ?? "2025-04-01-preview",
          deployment: opts.deployment,
        })) as unknown as ResponsesLike);
  return {
    async generate(req: GenerateRequest): Promise<GenerateResult> {
      const res = await client.responses.create({
        model: opts.deployment,
        instructions: req.system,
        max_output_tokens: req.maxTokens,
        input: req.messages.flatMap(toItems),
        tools: req.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })),
        ...(req.forceTool ? { tool_choice: { type: "function", name: req.forceTool } } : {}),
      });
      const output: any[] = res.output ?? [];
      const text = output
        .filter((o) => o.type === "message")
        .flatMap((o) => o.content ?? [])
        .filter((c: any) => c.type === "output_text")
        .map((c: any) => c.text)
        .join("\n");
      const toolCalls = output
        .filter((o) => o.type === "function_call")
        .map((o) => ({ id: o.call_id, name: o.name, args: safeParse(o.arguments) }));
      const incomplete = res.status === "incomplete" && res.incomplete_details?.reason === "max_output_tokens";
      return {
        text: text || undefined,
        toolCalls,
        usage: { inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 },
        stop: toolCalls.length ? "tool_use" : incomplete ? "max_tokens" : "end",
      };
    },
  };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return { _unparsed: s };
  }
}
