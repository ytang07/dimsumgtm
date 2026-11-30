import type { z } from "zod";
import type { ModelProvider, Part, ToolSpec } from "../../server/providers/types";

// Zod 4's message is a JSON dump; this reads as "angles: Too small: expected array to have >=3 items".
export const zodProblem = (error: z.ZodError) =>
  error.issues.map((i) => `${i.path.length ? i.path.join(".") : "answer"}: ${i.message}`).join("; ");

// The model never gave a valid answer; provider errors are thrown as they are.
export class ToolFailedError extends Error {}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

// One forced tool call; an invalid answer is retried once with the problem appended, then fails with `failure`.
export async function callTool<T>(
  provider: ModelProvider,
  opts: { system: string; user: string; parts?: Part[]; tool: ToolSpec; maxTokens: number; parse: (args: unknown) => Parsed<T>; failure: string },
): Promise<T> {
  const base = { role: "user" as const, content: [{ type: "text" as const, text: opts.user }, ...(opts.parts ?? [])] };
  let problem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const messages = problem
      ? [base, { role: "user" as const, content: [{ type: "text" as const, text: `Your last answer was invalid: ${problem}. Call ${opts.tool.name} again.` }] }]
      : [base];
    const res = await provider.generate({ system: opts.system, messages, tools: [opts.tool], maxTokens: opts.maxTokens, forceTool: opts.tool.name });
    const call = res.toolCalls.find((c) => c.name === opts.tool.name);
    const r = call ? opts.parse(call.args) : ({ ok: false, error: `no ${opts.tool.name} call` } as const);
    if (r.ok) return r.value;
    problem = r.error;
  }
  throw new ToolFailedError(`${opts.failure}: ${problem}`);
}

export const rulesText = (rules: { text: string }[]) => (rules.length ? rules.map((r) => `- ${r.text}`).join("\n") : "(none yet)");
