import type { Db } from "../db/client";
import type { ProviderFor } from "../providers/registry";
import { addUsage, ZERO_USAGE, type Message, type ToolSpec } from "../providers/types";
import { ENGAGEMENT_RATE_DEFINITION, queryToolSpecs, runQueryTool } from "../report/queries";
import { findUntracedNumbers } from "../report/trace";
import type { RunManager } from "../runs/manager";
import { activeTopics } from "../topics/tag";

export type Audience = "me" | "partner";

export const DEFAULT_REQUEST =
  "Show my top posts overall and by topic for the last 28 days, followers and the change since the last collection for each account, and a comparison across platforms.";

const AUDIENCE: Record<Audience, string> = {
  me: "This report is for the account owner. Include commentary, comparisons between platforms and topics, and 3–5 concrete suggestions for what to post more or less of.",
  partner:
    "This report goes to a sponsor or partner. Include only what the request asks for, in a plain, neutral tone. No suggestions, no internal notes, no commentary on strategy. Leave out accounts and posts outside the request entirely.",
};

const FINISH: ToolSpec = {
  name: "finish_report",
  description: "Submit the finished report as Markdown. Don't include a 'Data used' section; it's added automatically.",
  parameters: { type: "object", properties: { markdown: { type: "string" } }, required: ["markdown"] },
};

function dataContext(db: Db): string {
  const accounts = db.prepare("select id, platform, handle, kind from accounts where user_id = 'local' order by platform, id").all() as any[];
  const posts = (db.prepare("select count(*) n from posts where user_id = 'local'").get() as any).n;
  const last = (db.prepare("select max(captured_at) t from post_metric_snapshots").get() as any).t;
  const topics = activeTopics(db);
  return [
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
    `Accounts: ${accounts.map((a) => `${a.id} = ${a.platform} ${a.handle} (${a.kind})`).join("; ") || "none"}.`,
    `Posts stored: ${posts}. Last collected: ${last ? new Date(last).toISOString().slice(0, 16).replace("T", " ") : "never"}.`,
    `Topics: ${topics.join(", ") || "none yet"}.`,
    "X (regular account) has no reach or impressions; only per-post views, likes, reposts (shares), replies (comments), bookmarks (saves) and followers.",
  ].join("\n");
}

export function lastCollectedAt(db: Db): string {
  const t = (db.prepare("select max(captured_at) t from post_metric_snapshots").get() as any).t;
  return t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") + " UTC" : "never";
}

export interface ReportDeps {
  db: Db;
  runs: RunManager;
  providerFor: ProviderFor;
}

const MAX_STEPS = 25;

export function startReport(deps: ReportDeps, input: { modelId: number; request: string; audience: Audience }): number {
  const request = input.request.trim() || DEFAULT_REQUEST;
  return deps.runs.start("report", { request, audience: input.audience }, input.modelId, async (ctx) => {
    const { db } = deps;
    const w = ctx.worker("Report");
    const provider = deps.providerFor(input.modelId);
    const system = [
      "You write analytics reports from a database of the user's own social media posts and accounts.",
      AUDIENCE[input.audience],
      "Get every number from the query tools. Never estimate, round loosely, or compute numbers yourself; if you need a total, median or average, use segment_posts.",
      "If the request needs data that isn't collected (for example reach or impressions on X), say so explicitly rather than leaving it out.",
      "Write Markdown with short sections and tables where they help. Link posts by their URL. When done, call finish_report.",
      "",
      dataContext(db),
    ].join("\n");
    const tools = [...queryToolSpecs, FINISH];
    const messages: Message[] = [{ role: "user", content: [{ type: "text", text: request }] }];
    const queries: { name: string; args: unknown; rows: number }[] = [];
    const results: unknown[] = [];
    let usage = ZERO_USAGE;
    let retried = false;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (ctx.signal.aborted) return void w.end("stopped", undefined, usage);
      const out = await provider.generate({ system, messages, tools, maxTokens: 8000 });
      usage = addUsage(usage, out.usage);
      if (out.text) w.step({ kind: "model", payload: { text: out.text } });
      messages.push({ role: "assistant", content: out.text ? [{ type: "text", text: out.text }] : [], toolCalls: out.toolCalls });
      if (!out.toolCalls.length) {
        messages.push({ role: "user", content: [{ type: "text", text: "Use the query tools, then call finish_report." }] });
        continue;
      }
      const toolResults: Extract<Message, { role: "tool" }>["results"] = [];
      for (const c of out.toolCalls) {
        w.step({ kind: "tool_call", payload: { name: c.name, args: c.args } });
        if (c.name === "finish_report") {
          const markdown = String((c.args as any)?.markdown ?? "");
          const untraced = findUntracedNumbers(markdown, results);
          if (untraced.length && !retried) {
            retried = true;
            w.step({ kind: "log", payload: `Numbers not found in the query results: ${untraced.join(", ")}. Asking the model to fix them.` });
            toolResults.push({
              callId: c.id,
              isError: true,
              content: [{ type: "text", text: `These numbers don't appear in any query result: ${untraced.join(", ")}. Replace them with numbers from the queries (run more queries if needed) or remove them, then call finish_report again.` }],
            });
            continue;
          }
          const warning = untraced.length
            ? `> **Check these numbers:** ${untraced.join(", ")}. They don't match any query result for this report.\n\n`
            : "";
          const dataUsed = [
            "## Data used",
            `- Last collection: ${lastCollectedAt(db)}`,
            ...queries.map((q) => `- \`${q.name}\` ${JSON.stringify(q.args)} → ${q.rows} rows`),
            `- ${ENGAGEMENT_RATE_DEFINITION}`,
          ].join("\n");
          const full = `${warning}${markdown.trim()}\n\n${dataUsed}\n`;
          const reportId = Number(
            db
              .prepare("insert into reports (run_id, request, audience, markdown, queries, warnings, created_at) values (?, ?, ?, ?, ?, ?, ?)")
              .run(ctx.runId, request, input.audience, full, JSON.stringify(queries), untraced.length ? JSON.stringify(untraced) : null, Date.now()).lastInsertRowid,
          );
          w.step({ kind: "log", payload: { reportId, warnings: untraced } });
          return void w.end("done", undefined, usage);
        }
        try {
          const result = runQueryTool(db, c.name, c.args);
          results.push(result);
          queries.push({ name: c.name, args: c.args, rows: Array.isArray(result) ? result.length : 1 });
          const textOut = JSON.stringify(result);
          w.step({ kind: "tool_result", payload: { name: c.name, rows: Array.isArray(result) ? result.length : 1 } });
          toolResults.push({ callId: c.id, content: [{ type: "text", text: textOut.slice(0, 60_000) }] });
        } catch (err) {
          toolResults.push({ callId: c.id, isError: true, content: [{ type: "text", text: (err as Error).message }] });
        }
      }
      messages.push({ role: "tool", results: toolResults });
    }
    w.end("failed", `no report after ${MAX_STEPS} steps`, usage);
  });
}
