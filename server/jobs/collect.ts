import type { Page } from "playwright-core";
import { join } from "node:path";
import { lastSuccessfulCollect, saveRecords } from "../collect/store";
import { collectWindow } from "../collect/window";
import type { Settings } from "../config";
import { AnalyticsRecord } from "../connectors/analytics";
import type { Connector, DiscoveredAccount } from "../connectors/define";
import { accountLogin, setLoginStatus, type Login } from "../connectors/logins";
import { accountsFor, connectorState, type AccountRow } from "../connectors/state";
import type { Db } from "../db/client";
import { runAgent as realRunAgent, type AgentResult, type RunAgentOpts } from "../engine/loop";
import type { ProviderFor } from "../providers/registry";
import type { ModelProvider } from "../providers/types";
import { homeUrlOf } from "../routes/connectors";
import type { RunCtx, RunManager, WorkerHandle } from "../runs/manager";
import { humanDelay } from "../runtime/browser";
import { profilePath, type BrowserPool } from "../runtime/pool";
import type { tagNewPosts as TagFn } from "../topics/tag";

export const CAPABILITY = "analytics.read";

export interface CollectDeps {
  db: Db;
  runs: RunManager;
  browsers: BrowserPool;
  home: string;
  connectors: Connector[];
  providerFor: ProviderFor;
  artifactsDir: string;
  settings(): Settings;
  tagNewPosts: typeof TagFn;
  runAgent?: (o: RunAgentOpts) => Promise<AgentResult>;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

// "ai agents, evals" → ["ai agents", "evals"]
export function queryTerms(query: string | undefined): string[] {
  return (query ?? "").split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
}

const mentions = (text: string | undefined, terms: string[]) => !!text && terms.some((t) => text.toLowerCase().includes(t));

function instructions(since: Date, refreshSince: Date, backfill: boolean, terms: string[]) {
  return [
    backfill ? "This is the first collection for this account, so go back through older posts." : "This is a routine collection.",
    `Record posts published on or after ${day(since)}.`,
    refreshSince < since ? `Also record fresh numbers for posts published on or after ${day(refreshSince)}.` : "",
    `Record exactly one item with type "account" (followers and any account totals shown), and one item with type "post" per post.`,
    terms.length ? `Only record posts whose text mentions any of: ${terms.map((t) => `"${t}"`).join(", ")}. Skip the rest, but still record the account item.` : "",
    `For each post include url, externalId (the post's id from its URL), publishedAt (ISO date) when shown, format, the full caption or text, and every count shown.`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function collectAccount(
  deps: CollectDeps,
  ctx: RunCtx,
  provider: ModelProvider,
  c: Connector,
  acc: AccountRow,
  login: Login,
  w: WorkerHandle,
  terms: string[],
): Promise<number[]> {
  const cap = c.capabilities[CAPABILITY];
  const mode = connectorState(deps.db, c).mode;
  if (mode === "desktop") return void w.end("failed", "Desktop mode is not available yet"), [];
  if (mode === "api") return void w.end("failed", "API mode is not available yet"), [];

  let page: Page | undefined;
  try {
    page = await deps.browsers.for(profilePath(deps.home, login)).newPage();
    await page.goto(homeUrlOf(c), { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForLoadState?.("networkidle", { timeout: 5_000 }).catch(() => {});
    const check = await c.auth.checkSignedIn(page);
    if (!check.signedIn) {
      setLoginStatus(deps.db, login.id, "signed_out");
      w.step({ kind: "log", payload: `Signed out of ${c.name}. Sign in from the Connectors page.` });
      w.end("signed_out", "signed out");
      return [];
    }

    const now = new Date();
    // A filtered run looks across the whole backfill period and leaves the incremental marker alone.
    const win = collectWindow(terms.length ? null : lastSuccessfulCollect(deps.db, acc.id), now, deps.settings());
    const account: DiscoveredAccount = { externalId: acc.externalId, handle: acc.handle, kind: acc.kind };
    w.step({
      kind: "log",
      payload: terms.length
        ? `Collecting your posts since ${day(win.since)} that mention ${terms.join(" or ")}.`
        : `Collecting since ${day(win.since)}${win.backfill ? " (first run, going back further)" : ""}.`,
    });

    let records: AnalyticsRecord[] | null = null;
    let cutOff: string | undefined;
    if (cap.run) {
      try {
        const raw = await cap.run({ page, account, since: win.since, refreshSince: win.refreshSince, pace: () => humanDelay(1500, 5000, win.backfill ? 2 : 1), log: (m) => w.step({ kind: "log", payload: m }) });
        const parsed = raw.map((r) => AnalyticsRecord.safeParse(r));
        const bad = parsed.findIndex((p) => !p.success);
        if (bad >= 0 || !parsed.length) {
          const why = bad >= 0 ? (parsed[bad] as any).error.issues.map((i: any) => `${i.path.join(".")} ${i.message}`).join("; ") : "no records";
          w.step({ kind: "log", payload: `Built-in extraction didn't match the page (${why}). Handing over to the agent.` });
        } else {
          records = parsed.map((p) => (p as { data: AnalyticsRecord }).data);
          w.step({ kind: "log", payload: `Built-in extraction read ${records.length} records.` });
          if (typeof (raw as { incomplete?: unknown }).incomplete === "string") cutOff = (raw as unknown as { incomplete: string }).incomplete;
        }
      } catch (err) {
        if (page.isClosed?.()) cutOff = "The agent's Chrome window was closed during the run";
        else w.step({ kind: "log", payload: `Built-in extraction failed (${(err as Error).message}). Handing over to the agent.` });
      }
    }

    let status: AgentResult["status"] = "done";
    let error: string | undefined;
    if (cutOff) {
      // Keep what was read, but don't count the run as complete, so the next one covers the rest.
      w.step({ kind: "log", payload: `${cutOff}. Keeping what was read so far.` });
      records ??= [];
      status = "failed";
      error = cutOff;
    }
    let usage;
    if (!records && !cutOff) {
      const result = await (deps.runAgent ?? realRunAgent)({
        provider,
        page,
        connector: c,
        capability: cap,
        account,
        instructions: instructions(win.since, win.refreshSince, win.backfill, terms),
        signal: ctx.signal,
        onStep: (s) => w.step(s),
        artifactsDir: join(deps.artifactsDir, String(ctx.runId)),
        paceFactor: win.backfill ? 2 : 1,
      });
      records = result.records as AnalyticsRecord[];
      status = result.status;
      error = result.error;
      usage = result.usage;
      if (status === "signed_out") setLoginStatus(deps.db, login.id, "signed_out");
    }
    records ??= [];

    if (terms.length) {
      const before = records.length;
      records = records.filter((r) => r.type !== "post" || mentions(r.text, terms));
      const dropped = before - records.length;
      if (dropped) w.step({ kind: "log", payload: `Left out ${dropped} posts that don't mention the query.` });
    }
    const saved = saveRecords(deps.db, { runId: ctx.runId, accountId: acc.id, records, capturedAt: now });
    w.step({ kind: "log", payload: `Saved ${saved.posts} posts (${saved.newPostIds.length} new) and ${saved.snapshots} snapshots.` });
    // An account always has recent posts to record or refresh; none means the run didn't really work.
    if (status === "done" && saved.posts === 0 && !terms.length) {
      status = "failed";
      error = "No posts were recorded. Open the step log to see why.";
    }
    w.end(status, error, usage);
    return saved.newPostIds;
  } catch (err) {
    w.end(ctx.signal.aborted ? "stopped" : "failed", (err as Error).message);
    return [];
  } finally {
    await page?.close().catch(() => {});
  }
}

export function startCollect(deps: CollectDeps, { modelId, query }: { modelId: number; query?: string }): number {
  const terms = queryTerms(query);
  const params = terms.length ? { modelId, query: terms.join(", ") } : { modelId };
  return deps.runs.start("collect", params, modelId, async (ctx) => {
    const provider = deps.providerFor(modelId);
    // Only accounts whose login the Connectors page has confirmed as signed in; others are never opened.
    const connected = deps.connectors.filter((c) => c.kind === "site" && c.capabilities[CAPABILITY] && connectorState(deps.db, c).enabled);
    const jobs = connected.flatMap((c) =>
      accountsFor(deps.db, c.id)
        .filter((a) => a.included)
        .map((acc) => ({ c, acc, login: accountLogin(deps.db, acc.id) }))
        .filter((j): j is typeof j & { login: Login } => j.login?.status === "signed_in"),
    );
    if (!jobs.length) throw new Error("No signed-in accounts to collect. Sign in on the Connectors page and press Check.");

    const newIds = (
      await Promise.all(jobs.map(({ c, acc, login }) => collectAccount(deps, ctx, provider, c, acc, login, ctx.worker(`${c.name}: ${acc.handle}`, acc.id), terms)))
    ).flat();

    if (newIds.length && !ctx.signal.aborted) {
      const w = ctx.worker("Topics");
      try {
        const out = await deps.tagNewPosts(deps.db, provider, newIds);
        w.step({ kind: "log", payload: `Tagged ${out.tagged} posts, ${out.untagged} without text. Suggested topics: ${out.suggested.join(", ") || "none"}.` });
        w.end("done");
      } catch (err) {
        w.end("failed", (err as Error).message);
      }
    }
  });
}
