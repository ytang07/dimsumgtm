import type { Page } from "playwright-core";
import type { Capability, Connector, DiscoveredAccount } from "../connectors/define";
import { addUsage, ZERO_USAGE, type Message, type ModelProvider, type Usage } from "../providers/types";
import { createPolicy } from "./policy";
import { browserToolSpecs, executeTool, type ToolEnv } from "./tools";

export interface StepEvent {
  kind: "model" | "tool_call" | "tool_result" | "refusal" | "log";
  payload: unknown;
  screenshotPath?: string;
}

export interface AgentResult {
  status: "done" | "failed" | "stopped" | "signed_out";
  records: unknown[];
  summary?: string;
  error?: string;
  usage: Usage;
}

export interface RunAgentOpts {
  provider: ModelProvider;
  page: Page;
  connector: Connector;
  capability: Capability;
  account: DiscoveredAccount;
  instructions: string;
  signal: AbortSignal;
  onStep(step: StepEvent): void;
  artifactsDir: string;
  paceFactor?: number;
}

const RULES = `Rules:
- Only record numbers you read on a page in this session. Never estimate, round or fill in a number.
- If a number isn't shown, leave that field out.
- Use read_page to read text; use screenshot only when the text doesn't make sense.
- Don't click anything that would change the account (follow, like, post, message, edit). Those clicks are blocked anyway.
- If you see a login page, call report_signed_out.
- Call finish when you've recorded everything the playbook asks for.`;

const KEEP_SNAPSHOTS = 2;
const LOG_CAP = 2000;

// Older page snapshots are replaced with a stub so the conversation doesn't grow without bound.
function pruneSnapshots(messages: Message[]) {
  let kept = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    for (const r of m.results) {
      const big = r.content.some((p) => (p.type === "text" && p.text.length > 3000) || p.type === "image");
      if (!big) continue;
      if (kept++ >= KEEP_SNAPSHOTS) r.content = [{ type: "text", text: "[earlier page content removed; call read_page again if needed]" }];
    }
  }
}

const clip = (s: string) => (s.length > LOG_CAP ? `${s.slice(0, LOG_CAP)}… (${s.length} chars)` : s);

export async function runAgent(opts: RunAgentOpts): Promise<AgentResult> {
  const { provider, page, connector, capability, account, signal, onStep } = opts;
  const policy = createPolicy(connector, capability);
  const env: ToolEnv = {
    page,
    policy,
    capability,
    visited: new Set(),
    refs: new Map(),
    records: [],
    artifactsDir: opts.artifactsDir,
    paceFactor: opts.paceFactor ?? 1,
    minDelayMs: connector.limits.minDelayMs,
  };
  const tools = browserToolSpecs(capability);
  const system = `You are collecting data from ${connector.name} for the account ${account.handle} (${account.kind}).\n\n${opts.instructions}\n\nPlaybook:\n${capability.playbook}\n\n${RULES}`;
  const messages: Message[] = [
    { role: "user", content: [{ type: "text", text: `Start at: ${capability.startUrls(account).join(" or ")}` }] },
  ];
  let usage = ZERO_USAGE;
  let nudges = 0;
  const end = (status: AgentResult["status"], extra: Partial<AgentResult> = {}): AgentResult => ({
    status,
    records: env.records,
    usage,
    ...extra,
  });

  while (true) {
    if (signal.aborted) return end("stopped");
    const tick = policy.tick("step");
    if (!tick.ok) return end("failed", { error: tick.reason });

    pruneSnapshots(messages);
    let out;
    try {
      out = await provider.generate({ system, messages, tools, maxTokens: 4096 });
    } catch (err) {
      return end("failed", { error: `model error: ${(err as Error).message}` });
    }
    usage = addUsage(usage, out.usage);
    if (signal.aborted) return end("stopped");
    if (out.text) onStep({ kind: "model", payload: { text: out.text } });

    messages.push({ role: "assistant", content: out.text ? [{ type: "text", text: out.text }] : [], toolCalls: out.toolCalls });
    if (!out.toolCalls.length) {
      if (++nudges > 2) return end("failed", { error: "the model stopped without calling finish" });
      messages.push({ role: "user", content: [{ type: "text", text: "Continue using the tools. Call finish when done." }] });
      continue;
    }

    const results: Extract<Message, { role: "tool" }>["results"] = [];
    for (const call of out.toolCalls) {
      if (signal.aborted) return end("stopped");
      onStep({ kind: "tool_call", payload: { name: call.name, args: call.args } });
      let outcome;
      try {
        outcome = await executeTool(call.name, call.args, env);
      } catch (err) {
        outcome = { kind: "result" as const, content: [{ type: "text" as const, text: `Error: ${(err as Error).message}` }], isError: true };
      }
      if (outcome.kind === "finish") {
        onStep({ kind: "log", payload: { finished: outcome.summary } });
        return end("done", { summary: outcome.summary });
      }
      if (outcome.kind === "signed_out") {
        onStep({ kind: "log", payload: { signedOut: outcome.reason } });
        return end("signed_out", { error: `signed out: ${outcome.reason}` });
      }
      const textOut = outcome.content.map((p) => (p.type === "text" ? p.text : "[image]")).join("\n");
      if ("refusal" in outcome && outcome.refusal) onStep({ kind: "refusal", payload: { name: call.name, args: call.args, reason: outcome.refusal } });
      else onStep({ kind: "tool_result", payload: { name: call.name, isError: !!outcome.isError, text: clip(textOut) }, screenshotPath: outcome.screenshotPath });
      results.push({ callId: call.id, content: outcome.content, isError: outcome.isError });
    }
    messages.push({ role: "tool", results });
  }
}
