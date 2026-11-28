export type JSONSchema = Record<string, unknown>;

export type Part =
  | { type: "text"; text: string }
  | { type: "image"; mediaType: "image/png"; base64: string };

export type ToolCall = { id: string; name: string; args: unknown };

export type Message =
  | { role: "user"; content: Part[] }
  | { role: "assistant"; content: Part[]; toolCalls?: ToolCall[] }
  | { role: "tool"; results: { callId: string; content: Part[]; isError?: boolean }[] };

export type ToolSpec = { name: string; description: string; parameters: JSONSchema };

export type Usage = { inputTokens: number; outputTokens: number };

export type StopReason = "end" | "tool_use" | "max_tokens";

export interface GenerateRequest {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxTokens: number;
  // Ask the model to call this tool (used for structured output such as tagging).
  forceTool?: string;
}

export interface GenerateResult {
  text?: string;
  toolCalls: ToolCall[];
  usage: Usage;
  stop: StopReason;
}

export interface ModelProvider {
  generate(req: GenerateRequest): Promise<GenerateResult>;
}

export const addUsage = (a: Usage, b: Usage): Usage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
});

export const ZERO_USAGE: Usage = { inputTokens: 0, outputTokens: 0 };
