# Agent Hub: Foundation, Collect and Report Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local app where Yujian signs in to Instagram, Rednote, TikTok, LinkedIn (personal + company pages) and X in an agent-driven Chrome, collects their own analytics into SQLite, tags posts by topic, and gets segmented reports written by Claude or Azure OpenAI.

**Architecture:** One Node process (Fastify) serves a React UI, an API and an in-process job runner. One agent engine, provider-agnostic, drives the installed Chrome through Playwright; every tool call passes a policy layer enforced in code. Site knowledge lives in connector modules; jobs (collect, report) fan out one worker per account.

**Tech Stack:** Node 26, TypeScript (strict, ESM), Fastify, Vite + React, Playwright, Drizzle ORM + better-sqlite3 (fallback: `node:sqlite` if better-sqlite3 doesn't build on Node 26), zod, `@anthropic-ai/sdk`, `openai` (`AzureOpenAI` client, Responses API), vitest, `concurrently`, `tsx`.

**Spec:** `docs/superpowers/specs/2026-11-27-agent-hub-design.md`. Read it before starting any task.

**Out of scope for this plan:** desktop control (phase 3; a mode flag only, with a `desktop` mode refused at runtime as "not yet available") and the content pipeline (phase 4).

## Global Constraints

- Server binds `127.0.0.1` only. Default port `4317`, overridable with `PORT`.
- Data lives in `~/.agent-hub/` (`data.db`, `chrome-profile/`, `artifacts/`); `AGENT_HUB_HOME` overrides it (tests always set it to a temp dir).
- API keys come only from `.env.local` (`ANTHROPIC_API_KEY`, `AZURE_OPENAI_API_KEY`). They are never stored in the DB, never returned by any route, and never imported by `web/`.
- The app never stores or types social media passwords.
- Every user-data table has `user_id TEXT NOT NULL DEFAULT 'local'`.
- Chrome: `launchPersistentContext(profileDir, { channel: "chrome", headless: false })`. One browser, one profile; workers are tabs.
- Human pacing: randomized 1500–5000 ms between browser actions; backfill uses 2× that.
- Read capabilities never type, except into fields the connector lists in `allowTypeInto`.
- Every number in a report must appear in that report's tool results. Missing data is shown as missing.
- Collect window: first run backfills 90 days; later runs collect posts newer than the last successful collect plus refresh metrics for posts from the last 30 days. Both numbers are settings (`backfillDays`, `refreshDays`).
- Engagement rate = (likes + comments + shares + saves, nulls counted as 0) ÷ (views ?? impressions); `null` if the denominator is null or 0.
- Default model IDs: `claude-opus-5-5` (Anthropic). Azure deployments are user-entered.
- Code style: two-space indent, double quotes, semicolons.

## Review Focus

1. **Abbreviated and localized counts** ("12.4K", "1.2M", "1,234", "1.2万", "3.4亿", "—"): must parse to exact integers or `null`, never to 12 or NaN. Pinned in Task 6 (`parseCount`).
2. **Session expires mid-run:** that worker ends as `signed_out`, the other workers finish, and the report lists the platform as "not collected: signed out". Pinned in Tasks 10 and 13.
3. **A site changes its layout so deterministic `run()` returns schema-invalid data:** nothing invalid is saved; the agent loop takes over; if it also fails, the worker fails with the validation error. Pinned in Task 13.
4. **The same post is collected in two runs (backfill + refresh overlap):** one `posts` row, two `post_metric_snapshots`; user-set topic tags survive. Pinned in Tasks 12 and 14.
5. **Stop pressed mid-run, or the app restarts during a run:** the run ends `stopped` (or `interrupted` on next boot), its tabs close, and data already recorded is kept and tied to that run. Pinned in Task 10.

---

## File Structure

```
package.json, tsconfig.json, vitest.config.ts, .gitignore, .env.local.example
server/
  index.ts                 boot: config, db, routes, static web, recover interrupted runs
  app.ts                   buildApp(deps) -> Fastify instance (used by tests)
  config.ts                paths, port, settings, secrets
  db/schema.ts, db/client.ts
  providers/types.ts, providers/anthropic.ts, providers/azure-openai.ts, providers/registry.ts
  connectors/define.ts     defineConnector + types
  connectors/analytics.ts  AnalyticsRecord zod schema, parseCount
  connectors/index.ts      list of built-in connectors
  connectors/{instagram,tiktok,rednote,linkedin,x}.ts
  runtime/browser.ts       BrowserRuntime (Playwright)
  runtime/snapshot.ts      page -> text tree with refs
  engine/policy.ts, engine/tools.ts, engine/loop.ts
  runs/manager.ts, runs/events.ts
  collect/window.ts, collect/store.ts
  jobs/collect.ts, jobs/report.ts
  topics/tag.ts
  report/queries.ts, report/trace.ts, report/pdf.ts
  routes/{health,models,connectors,runs,topics,reports,settings}.ts
web/
  index.html, main.tsx, api.ts, App.tsx
  pages/{Dashboard,Runs,RunView,Reports,ReportView,Topics,Connectors,Models,Settings}.tsx
tests/ (mirrors server/), tests/fixtures/
```

---

### Task 1: Project scaffold

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`, `.env.local.example`, `server/app.ts`, `server/index.ts`, `server/routes/health.ts`, `web/index.html`, `web/main.tsx`, `web/App.tsx`, `vite.config.ts`
- Test: `tests/routes/health.test.ts`

**Interfaces:**
- Produces: `buildApp(deps: AppDeps): Promise<FastifyInstance>`, where `AppDeps` grows in later tasks (`config`, `db`, `providers`, `runs`, `browser`). `GET /api/health` → `{ ok: true }`.

- [ ] **Step 1:** `git init`. Commit the existing `docs/` first: `git add docs && git commit -m "Add design doc and plan"`.
- [ ] **Step 2: Write the failing test.** `health.test.ts`: build the app with minimal deps, `app.inject({ method: "GET", url: "/api/health" })`, then expect status 200 and body `{ ok: true }`.
- [ ] **Step 3:** Run `npx vitest run tests/routes/health.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Implement.** Scripts:
  - `dev` = `concurrently "tsx watch server/index.ts" "vite"` (Vite proxies `/api` to 4317)
  - `build` = `vite build && tsc -p tsconfig.json --noEmit`
  - `start` = `tsx server/index.ts` (serves `dist/web` via `@fastify/static`)
  - `test` = `vitest run`
  - `typecheck` = `tsc --noEmit`

  `.gitignore` covers `node_modules`, `dist`, `.env.local` and `tests/fixtures/private/`. `.env.local.example` lists both key names with empty values. The web app renders "Agent Hub".
- [ ] **Step 5:** Run `npm test` and `npm run typecheck`. Expected: both pass.
- [ ] **Step 6:** Commit: "Scaffold server, web and tests".

### Task 2: Config, settings and secrets

**Files:**
- Create: `server/config.ts`
- Test: `tests/config.test.ts`

**Interfaces:**
- Produces: `loadConfig(env = process.env): Config` with `{ home, dbPath, profileDir, artifactsDir, port, host: "127.0.0.1" }`. `interface Secrets { get(name: "ANTHROPIC_API_KEY" | "AZURE_OPENAI_API_KEY"): string | undefined }` and `envSecrets(envFilePath): Secrets`. `Settings = { backfillDays: number; refreshDays: number; weeklyCollect: { enabled: boolean; weekday: number; hour: number } }`, defaults `{ 90, 30, { false, 1, 9 } }`.

- [ ] **Step 1: Write the failing tests:**
  - `AGENT_HUB_HOME=/tmp/x` gives `dbPath === "/tmp/x/data.db"`.
  - The default home is `~/.agent-hub`.
  - `PORT=5000` gives `port === 5000`.
  - `envSecrets` reads a temp `.env.local` and returns its key; a missing file returns `undefined`, not a throw.
  - `loadConfig` creates the home, profile and artifacts dirs.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement. Parse the `.env.local` with `dotenv.parse` (don't write into `process.env`).
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add config and secrets".

### Task 3: Database schema

**Files:**
- Create: `server/db/schema.ts`, `server/db/client.ts`, `drizzle.config.ts`
- Test: `tests/db/schema.test.ts`

**Interfaces:**
- Produces: `openDb(path: string): Db` (runs migrations on open; WAL mode). Tables and key columns, all with `user_id` default `'local'` and integer timestamps (ms):
  - `models`: id, name, provider (`anthropic` | `azure-openai`), model, endpoint?, api_version?, caps JSON `{tools, vision, computerUse}`, created_at
  - `connector_settings`: connector_id PK, mode (`browser` | `desktop` | `api`), enabled
  - `accounts`: id, platform, external_id, handle, kind (`personal` | `company_page` | `creator`), included (bool); unique (platform, external_id)
  - `runs`: id, job (`collect` | `report`), model_id, status (`queued` | `running` | `done` | `failed` | `stopped` | `interrupted`), started_at, finished_at, usage JSON, params JSON
  - `run_workers`: id, run_id, account_id?, label, status (`running` | `done` | `failed` | `signed_out` | `stopped`), error?
  - `run_steps`: id, worker_id, n, kind (`model` | `tool_call` | `tool_result` | `refusal` | `log`), payload JSON, screenshot_path?, at
  - `account_snapshots`: id, account_id, run_id, captured_at, followers?, followers_change?, profile_views?, reach?, impressions?, window_days
  - `posts`: id, account_id, url, external_id, published_at?, format, text?; unique (account_id, external_id)
  - `post_metric_snapshots`: id, post_id, run_id, captured_at, views?, impressions?, likes?, comments?, shares?, saves?, extra JSON
  - `topics`: id, name unique, status (`active` | `suggested` | `rejected`)
  - `post_topics`: post_id, topic_id, set_by (`model` | `user`), PK (post_id, topic_id); plus `posts.untagged` bool
  - `reports`: id, run_id, request, audience (`me` | `partner`), markdown, queries JSON, created_at
  - `saved_requests`: id, name, request, audience
  - `settings`: key PK, value JSON

- [ ] **Step 1: Write the failing tests.** Open a temp DB, insert an account and two posts with the same (account_id, external_id), and expect the second insert to throw a unique violation. Expect `user_id` to default to `'local'`. Reopen the same file and expect migrations not to fail.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement with Drizzle `sqliteTable`, and generate migrations into `server/db/migrations`.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add database schema".

### Task 4: Provider types and Anthropic adapter

**Files:**
- Create: `server/providers/types.ts`, `server/providers/anthropic.ts`
- Test: `tests/providers/anthropic.test.ts`, `tests/fixtures/anthropic-tool-use.json`

**Interfaces:**
- Produces (types.ts):
  - `type Part = { type: "text"; text: string } | { type: "image"; mediaType: "image/png"; base64: string }`
  - `type Message = { role: "user" | "assistant"; content: Part[] } | { role: "tool"; results: { callId: string; content: Part[]; isError?: boolean }[] }`
  - `type ToolSpec = { name: string; description: string; parameters: JSONSchema }`
  - `type ToolCall = { id: string; name: string; args: unknown }`
  - `type Usage = { inputTokens: number; outputTokens: number }`
  - `type StopReason = "end" | "tool_use" | "max_tokens"`
  - `interface ModelProvider { generate(req: { system: string; messages: Message[]; tools: ToolSpec[]; maxTokens: number }): Promise<{ text?: string; toolCalls: ToolCall[]; usage: Usage; stop: StopReason }> }`
  - The assistant `Message` also carries `toolCalls?: ToolCall[]`, so history round-trips.
- Produces: `createAnthropicProvider(opts: { apiKey: string; model: string; client?: AnthropicLike }): ModelProvider`

- [ ] **Step 1: Write the failing tests:**
  - With a fake `client.messages.create` returning the fixture (one text block plus one `tool_use` block), `generate` returns `toolCalls[0]` with `{ id, name: "navigate", args: { url: "https://x.com" } }`, `stop: "tool_use"`, and usage mapped.
  - A `tool` message is sent to the SDK as a user message with `tool_result` blocks, `is_error` included.
  - An image part becomes a base64 `image` block.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement the message and tool mapping.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add Anthropic provider".

### Task 5: Azure OpenAI adapter and model registry

**Files:**
- Create: `server/providers/azure-openai.ts`, `server/providers/registry.ts`, `server/routes/models.ts`
- Test: `tests/providers/azure-openai.test.ts`, `tests/routes/models.test.ts`

**Interfaces:**
- Consumes: the `ModelProvider` types (Task 4), `Secrets` (Task 2), `Db` (Task 3).
- Produces: `createAzureProvider(opts: { apiKey; endpoint; apiVersion; deployment; client? }): ModelProvider` using `client.responses.create` with function tools, mapping `function_call` items to `ToolCall` and tool results to `function_call_output` items. Also `providerFor(db, secrets, modelId): ModelProvider`, which throws `MissingKeyError` naming the env var. Routes:
  - `GET /api/models`
  - `POST /api/models` (zod-validated)
  - `DELETE /api/models/:id`
  - `POST /api/models/:id/test`: one-line round trip, returns `{ ok, latencyMs, error? }`

- [ ] **Step 1: Write the failing tests:**
  - The Azure fake client returns `function_call` output, and it maps to `ToolCall`.
  - A tool message becomes a `function_call_output` with a matching `call_id`.
  - No route response contains the string value of either API key. Set keys to `"sk-SECRET"` and assert `!JSON.stringify(body).includes("sk-SECRET")` for every models route.
  - `POST /api/models` with provider `azure-openai` and no endpoint returns 400.
  - `/test` with the key missing returns `{ ok: false, error: "ANTHROPIC_API_KEY is not set in .env.local" }`.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add Azure provider and model registry".

### Task 6: Connector format and analytics schema

**Files:**
- Create: `server/connectors/define.ts`, `server/connectors/analytics.ts`, `server/connectors/index.ts`
- Test: `tests/connectors/analytics.test.ts`, `tests/connectors/define.test.ts`

**Interfaces:**
- Produces (define.ts):
  - `type Mode = "browser" | "desktop" | "api"`
  - `interface Connector { id; name; kind: "site" | "tool"; domains: string[]; modes: Mode[]; defaultMode: Mode; auth: { loginUrl: string; checkSignedIn(page: Page): Promise<{ signedIn: boolean; handle?: string }>; listAccounts?(page: Page): Promise<DiscoveredAccount[]> }; limits: { minDelayMs: number; maxPages: number; maxSteps: number; maxMinutes: number }; capabilities: Record<string, Capability> }`
  - `DiscoveredAccount = { externalId; handle; kind: "personal" | "company_page" | "creator" }`
  - `Capability = { access: "read" | "write"; startUrls(account: DiscoveredAccount): string[]; playbook: string; output: ZodSchema; run?(ctx: CapabilityCtx): Promise<unknown>; allowTypeInto: string[] }`
  - `CapabilityCtx = { page: Page; account: DiscoveredAccount; since: Date; refreshSince: Date; pace(): Promise<void> }`
  - `defineConnector(c: Connector): Connector` validates its input (non-empty domains, `defaultMode` within `modes`).
  - When `listAccounts` is absent, the account is the single `{ externalId: handle, handle, kind }` from `checkSignedIn`.
- Produces (analytics.ts):
  - `parseCount(s: string | number | null | undefined): number | null`
  - `AnalyticsRecord`, a zod discriminated union:
    - `{ type: "account", sourceUrl, followers?, followersChange?, profileViews?, reach?, impressions?, windowDays }`
    - `{ type: "post", sourceUrl, url, externalId, publishedAt?, format, text?, views?, impressions?, likes?, comments?, shares?, saves?, extra? }`
  - Numeric fields accept number or string and pass through `parseCount`.

- [ ] **Step 1: Write the failing tests** (`parseCount`, from Review Focus 1):
  - `"12.4K"` → 12400, `"1.2M"` → 1200000, `"1,234"` → 1234, `"1.2万"` → 12000, `"3.4亿"` → 340000000
  - `"12.4k"` → 12400, `" 987 "` → 987, `"—"` → null, `""` → null, `"abc"` → null, `42` → 42
  - `AnalyticsRecord` rejects a post without `externalId`.
  - `defineConnector` throws when `defaultMode` isn't in `modes`.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement. Suffix multipliers: K 1e3, M 1e6, B 1e9, 万 1e4, 亿 1e8. Round to an integer.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add connector format and analytics schema".

### Task 7: Policy layer

**Files:**
- Create: `server/engine/policy.ts`
- Test: `tests/engine/policy.test.ts`

**Interfaces:**
- Consumes: `Connector`, `Capability` (Task 6).
- Produces: `createPolicy(connector, capability): Policy` with:
  - `checkUrl(url: string): Verdict`
  - `checkClick(el: { role: string; name: string }): Verdict`
  - `checkType(el: { role: string; name: string }): Verdict`
  - `tick(kind: "step" | "page"): Verdict` (counts against limits; time is checked on every tick)
  - `Verdict = { ok: true } | { ok: false; reason: string }`

- [ ] **Step 1: Write the failing tests:**
  - `checkUrl("https://www.instagram.com/x")` passes for domains `["instagram.com"]` (subdomains are allowed).
  - `checkUrl("https://evil-instagram.com")` is refused. So are `https://instagram.com.evil.io` and `javascript:alert(1)`.
  - `checkClick` refuses the names "Follow", "Like", "Post", "Send", "Delete", "Message", "Comment", "Subscribe", "Repost", "Share", "关注", "点赞", "发布", "删除", "私信", "评论", "收藏". It allows "Last 7 days", "Analytics", "Posts", "数据中心". Matching is case-insensitive on the whole word ("Following" in a tab name is allowed; "Follow" is refused).
  - `checkType` is refused for a read capability unless `el.name` matches an `allowTypeInto` entry.
  - `tick("step")` is refused once `maxSteps` is exceeded, with reason "step limit (N) reached".
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement. Allow only `http:` and `https:`. A host passes if it equals a domain or ends with `"." + domain`.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add policy layer".

### Task 8: Browser runtime and page snapshot

**Files:**
- Create: `server/runtime/browser.ts`, `server/runtime/snapshot.ts`
- Test: `tests/runtime/snapshot.test.ts`, `tests/fixtures/pages/analytics.html`

**Interfaces:**
- Produces:
  - `interface BrowserRuntime { newPage(): Promise<Page>; close(): Promise<void>; isOpen(): boolean }`
  - `createChromeRuntime(profileDir: string): BrowserRuntime`, which launches lazily on the first `newPage`.
  - `humanDelay(minMs = 1500, maxMs = 5000, factor = 1): Promise<void>`
  - `snapshot(page: Page): Promise<{ text: string; refs: Map<string, { role: string; name: string }> }>`
  - `resolveRef(page: Page, ref: string): Locator`
  - Snapshot text is one line per visible interactive or text-bearing element, `[e12] button "Last 7 days"` or `text "Impressions 12.4K"`, indented by depth and capped at 40,000 characters. Refs are stamped as `data-ah-ref` attributes in a `page.evaluate`.

- [ ] **Step 1: Write the failing test.** Using the fixture page loaded via `page.setContent` (Playwright with `channel: "chrome"`, headless in tests):
  - The snapshot contains `button "Last 7 days"` and `text "Impressions 12.4K"`.
  - Hidden elements (`display:none`) are absent.
  - `resolveRef(page, ref).click()` clicks the right button (the fixture's button sets `document.title`).
- [ ] **Step 2:** Run it and confirm it fails.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run it and confirm it passes.
- [ ] **Step 5:** Commit: "Add browser runtime and snapshot".

### Task 9: Browser tools and agent loop

**Files:**
- Create: `server/engine/tools.ts`, `server/engine/loop.ts`
- Test: `tests/engine/loop.test.ts`

**Interfaces:**
- Consumes: `ModelProvider` (Task 4), `Policy` (Task 7), `snapshot`/`resolveRef`/`humanDelay` (Task 8), `Capability.output` (Task 6).
- Produces:
  - `runAgent(opts: { provider: ModelProvider; page: Page; connector: Connector; capability: Capability; account: DiscoveredAccount; instructions: string; signal: AbortSignal; onStep(step: StepEvent): void; artifactsDir: string; paceFactor?: number }): Promise<AgentResult>`
  - After every `navigate` and `click`, the loop saves a PNG to `artifactsDir/<runId>/` and sets it as that step's `screenshotPath`, so the run view can show the latest one.
  - `AgentResult = { status: "done" | "failed" | "stopped"; records: unknown[]; summary?: string; error?: string; usage: Usage }`
  - Tools: `navigate`, `read_page`, `click`, `scroll`, `select`, `type` (only offered if `allowTypeInto` is non-empty), `screenshot`, `wait`, `record`, `finish`.
  - `record({ items })` validates each item against `capability.output`. It rejects an item whose `sourceUrl` wasn't visited in this run (a URL is visited if `navigate` went there or `page.url()` equalled it after a step). Rejections go back as `isError` tool results with the zod message.
  - A policy refusal returns an `isError` result and emits a `refusal` step; the loop continues.
  - `StepEvent = { kind: "model" | "tool_call" | "tool_result" | "refusal" | "log"; payload: unknown; screenshotPath?: string }`

- [ ] **Step 1: Write the failing tests.** Use a scripted fake provider (returns a queued list of tool calls) and a local fixture server on 127.0.0.1 whose host is in the test connector's domains:
  - navigate → read_page → record(valid item from the visited page) → finish gives `status: "done"` with 1 record.
  - Recording an item whose `sourceUrl` was never visited gives an `isError` result and nothing kept.
  - Clicking a "Follow" button gives a `refusal` step, and the page's click counter is unchanged.
  - Navigating to an off-allowlist host is refused, and `page.url()` is unchanged.
  - Aborting the signal mid-loop gives `status: "stopped"` with the records gathered so far.
  - When the provider never calls `finish`, the run fails at `maxSteps` with the policy reason.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement. Use `humanDelay` before each browser action (stub it to 0 ms in tests via `paceFactor: 0`). The system prompt is the instructions, then the playbook, then the rule "Only record numbers you read on the page; never estimate."
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add agent loop and browser tools".

### Task 10: Run manager, events and recovery

**Files:**
- Create: `server/runs/manager.ts`, `server/runs/events.ts`, `server/routes/runs.ts`
- Modify: `server/index.ts` (call `recoverInterrupted` on boot)
- Test: `tests/runs/manager.test.ts`, `tests/routes/runs.test.ts`

**Interfaces:**
- Consumes: `Db` (Task 3), `StepEvent` (Task 9).
- Produces:
  - `createRunManager(db): RunManager`, with:
    - `start(job, params, modelId, work: (ctx: RunCtx) => Promise<void>): runId`
    - `stop(runId)`
    - `subscribe(runId, fn): unsubscribe`
    - `recoverInterrupted(): number`
  - `RunCtx = { runId; signal: AbortSignal; worker(label: string, accountId?: number): WorkerHandle }`
  - `WorkerHandle = { step(e: StepEvent): void; end(status, error?: string, usage?: Usage): void }`
  - Steps persist to `run_steps` and are published to subscribers. Run status is `done` if any worker is done, `failed` if all failed, or `stopped` on abort.
  - `runs.usage` is the sum of the workers' usage plus a cost estimate. Prices come from optional `input_price_per_mtok` and `output_price_per_mtok` columns on `models`; the cost is null when they're unset.
  - Routes:
    - `GET /api/runs`
    - `GET /api/runs/:id` (workers plus their last 200 steps)
    - `GET /api/runs/:id/events` (SSE; replays persisted steps, then live)
    - `POST /api/runs/:id/stop`
    - `GET /api/artifacts/*` (screenshots from `artifactsDir` only; refuse `..`)

- [ ] **Step 1: Write the failing tests:**
  - Two workers, one ending `signed_out` and one `done`, give a run status of `done`, and the worker statuses are persisted (Review Focus 2).
  - `stop` aborts the signal, and the run ends `stopped` with the steps written before the stop kept (Review Focus 5).
  - A row left `running` in the DB becomes `interrupted` after `recoverInterrupted()`, which returns 1.
  - SSE replays existing steps before live ones.
  - `/api/artifacts/../data.db` returns 400.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add run manager and live events".

### Task 11: Connector routes and sign-in

**Files:**
- Create: `server/routes/connectors.ts`
- Test: `tests/routes/connectors.test.ts`

**Interfaces:**
- Consumes: `connectors` from `server/connectors/index.ts`, `BrowserRuntime` (Task 8), `Db`.
- Produces:
  - `GET /api/connectors` → `[{ id, name, modes, mode, enabled, status: "signed_in" | "signed_out" | "unknown", accounts: [{ id, handle, kind, included }] }]`. Status is cached from the last check and never stores credentials.
  - `POST /api/connectors/:id/sign-in`: opens `auth.loginUrl` in a new runtime tab and returns immediately.
  - `POST /api/connectors/:id/check`: opens the first start URL, runs `checkSignedIn` and `listAccounts`, upserts `accounts`, then closes the tab.
  - `PATCH /api/connectors/:id` takes `{ mode?, enabled? }`.
  - `PATCH /api/accounts/:id` takes `{ included }`.
  - Choosing `desktop` mode is saved; at run time Task 13 fails that worker with "Desktop mode is not available yet".

- [ ] **Step 1: Write the failing tests.** Use a fake connector and a fake runtime:
  - `check` upserts discovered accounts without duplicating on a second check.
  - `PATCH` with a mode not in `modes` returns 400.
  - New company pages default to `included: true`.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add connector routes and sign-in".

### Task 12: Collect window and storage

**Files:**
- Create: `server/collect/window.ts`, `server/collect/store.ts`
- Test: `tests/collect/window.test.ts`, `tests/collect/store.test.ts`

**Interfaces:**
- Consumes: `AnalyticsRecord` (Task 6), `Db`.
- Produces:
  - `collectWindow(lastSuccessAt: Date | null, now: Date, s: Settings): { since: Date; refreshSince: Date; backfill: boolean }`
  - `saveRecords(db, { runId, accountId, records: AnalyticsRecord[], capturedAt }): { posts: number; newPosts: number; snapshots: number }`
    - Posts are upserted on (account_id, external_id); `text`, `format` and `published_at` update if non-null.
    - Every post record adds one `post_metric_snapshots` row.
    - Account records add one `account_snapshots` row.
    - `lastSuccessfulCollect(db, accountId): Date | null`

- [ ] **Step 1: Write the failing tests:**
  - `collectWindow(null, now)` gives `since = now − 90d` and `backfill: true`.
  - `collectWindow(lastAt, now)` gives `since = lastAt`, `refreshSince = now − 30d`, `backfill: false`.
  - Saving the same post in two runs gives 1 `posts` row and 2 snapshots (Review Focus 4).
  - A second save with `text: undefined` keeps the earlier text.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement. Wrap each save in one transaction.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add collect window and storage".

### Task 13: Collect job

**Files:**
- Create: `server/jobs/collect.ts`
- Modify: `server/routes/runs.ts` (add `POST /api/collect` with `{ modelId }`)
- Test: `tests/jobs/collect.test.ts`

**Interfaces:**
- Consumes: `RunManager` (Task 10), `runAgent` (Task 9), `saveRecords`/`collectWindow` (Task 12), `tagNewPosts` (Task 14, injected), connectors, `BrowserRuntime`.
- Produces: `startCollect(deps, { modelId }): runId`. For each included account of each enabled connector, a worker in its own tab does the following:
  1. Run `checkSignedIn`. If not signed in, end the worker `signed_out`.
  2. If `mode === "desktop"`, end it `failed` with "Desktop mode is not available yet".
  3. If `capability.run` exists, call it and validate every item against `AnalyticsRecord`. If any item is invalid or it throws, log the reason and fall through to the agent; save nothing from the failed attempt.
  4. Run `runAgent` with instructions that include the window dates, and `paceFactor` 2 when backfilling.
  5. Call `saveRecords` and close the tab.

  After all workers finish, call `tagNewPosts` for the posts created in this run.

- [ ] **Step 1: Write the failing tests.** Use fake connectors, a fake runtime and a scripted provider:
  - A signed-out account gives that worker `signed_out` while the other worker is `done` and its records are saved (Review Focus 2).
  - `run()` returning an invalid item gives 0 records saved from `run()`, a log step naming the zod error, and the agent fallback invoked (Review Focus 3).
  - When both `run()` and the agent fail, the worker is `failed` with the error.
  - Backfill passes `paceFactor: 2`.
  - `tagNewPosts` is called with exactly the new post ids.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add collect job".

### Task 14: Topics and tagging

**Files:**
- Create: `server/topics/tag.ts`, `server/routes/topics.ts`
- Test: `tests/topics/tag.test.ts`, `tests/routes/topics.test.ts`

**Interfaces:**
- Consumes: `ModelProvider`, `Db`.
- Produces:
  - `tagNewPosts(db, provider, postIds: number[]): Promise<{ tagged: number; untagged: number; suggested: string[] }>`
    - Batches 20 posts per model call, using one forced tool, `tag_posts({ tags: [{ postId, topics: string[] }], suggestions: string[] })`.
    - Only `active` topic names are accepted as tags; others are dropped.
    - New suggestions insert as `suggested`; already-`rejected` names are ignored.
    - Posts with text shorter than 3 characters are marked `untagged` without a model call.
    - Existing `set_by: "user"` tags are never removed or duplicated.
  - Routes:
    - `GET/POST/PATCH /api/topics` (status changes: accept suggested → active; reject)
    - `GET /api/posts?platform&account&topic&from&to&untagged` (paged)
    - `PUT /api/posts/:id/topics` takes `{ topicIds }` and sets them `set_by: "user"`, replacing that post's tags

- [ ] **Step 1: Write the failing tests:**
  - A model tag naming a non-active topic is dropped.
  - A suggestion that matches a rejected topic isn't re-inserted.
  - An empty-text post is untagged and the fake provider isn't called.
  - Re-tagging a post whose user tag is "hiring" keeps "hiring" (Review Focus 4).
  - `PUT` replaces tags and sets `set_by: "user"`.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add topics and tagging".

### Task 15: Report query tools

**Files:**
- Create: `server/report/queries.ts`
- Test: `tests/report/queries.test.ts`

**Interfaces:**
- Consumes: `Db`.
- Produces. Each tool reads the latest metric snapshot per post. The three tools, with their argument and return types:
  - `queryPosts(db, f: PostFilter & { sortBy: Metric | "engagementRate"; limit: number })` returns `PostRow[]`. A `PostRow` has `platform, account, url, publishedAt, format, topics, text (first 200 chars), views, impressions, likes, comments, shares, saves, engagementRate`.
  - `segmentPosts(db, { by: "topic" | "platform" | "account" | "format" | "week"; filters: PostFilter; metric: Metric | "engagementRate" })` returns `{ segment, posts, total, median, mean }[]`. A post with two topics counts in both topic segments.
  - `accountSummary(db, { accounts?, from, to })` returns `{ account, platform, followers, followersChange, sinceLastCollect, reach, impressions, collectedAt }[]`.
- `PostFilter = { platforms?; accountIds?; topics?; formats?; from?; to? }`
- `Metric = "views" | "impressions" | "likes" | "comments" | "shares" | "saves"`
- `queryToolSpecs: ToolSpec[]` exposes the three tools to the model.

- [ ] **Step 1: Write the failing tests.** Seed a DB with two accounts, two topics and five posts with two snapshots each:
  - `queryPosts` sorted by likes uses the latest snapshot, not the first.
  - `engagementRate` for likes 10, comments 5, shares null, saves 5 and views 400 is `0.05`. A post with null views and null impressions has `engagementRate` null and sorts last.
  - `segmentPosts` by topic counts a two-topic post in both segments.
  - Filters by `from`/`to` use `published_at`.
  - `accountSummary.sinceLastCollect` is the follower difference between the last two snapshots, or null if there's only one.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add report query tools".

### Task 16: Report job, number tracing and export

**Files:**
- Create: `server/jobs/report.ts`, `server/report/trace.ts`, `server/report/pdf.ts`, `server/routes/reports.ts`
- Test: `tests/report/trace.test.ts`, `tests/jobs/report.test.ts`

**Interfaces:**
- Consumes: query tools (Task 15), `RunManager`, `ModelProvider`, `BrowserRuntime` (for PDF).
- Produces:
  - `findUntracedNumbers(markdown: string, toolResults: unknown[]): string[]`
    - Extracts numbers from the prose, ignoring the "Data used" section and code spans.
    - Normalizes "12,400", "12.4K" and percentages: "5%" matches 0.05 or 5.
    - Returns those not present in any tool result, using a tolerance of ±0.5% of the value or rounding to the displayed precision.
    - Exempt: four-digit years 1900–2100, day-of-month numbers inside dates, and integers 1–10.
  - `startReport(deps, { modelId, request, audience: "me" | "partner" }): runId`
    - The loop gives the model the query tools plus `finish_report({ markdown })`.
    - On finish it runs `findUntracedNumbers`. If anything is untraced, the model gets one retry with the list. If numbers are still untraced, it saves the report with a warning block at the top listing them.
    - It appends a generated "Data used" section: each query's args, the last collect time, and the engagement-rate definition.
    - It saves to `reports`.
  - An empty request uses the spec's default request. The audience prompts are:
    - `me`: commentary, comparisons and 3–5 suggestions.
    - `partner`: only what was asked, neutral tone, no suggestions or internal notes, no accounts outside the request.
    - Both say: "If the request needs data that isn't collected (e.g. reach or impressions on X), say so explicitly."
  - `renderPdf(runtime, markdown): Promise<Buffer>` (markdown → HTML via `marked`, `page.pdf()`).
  - Routes:
    - `POST /api/reports` takes `{ modelId, request, audience }` and returns `{ runId }`.
    - `GET /api/reports`
    - `GET /api/reports/:id`
    - `GET /api/reports/:id.md`
    - `GET /api/reports/:id.pdf`
    - `GET/POST/DELETE /api/saved-requests`

- [ ] **Step 1: Write the failing tests:**
  - `findUntracedNumbers("Followers rose to 12.4K (+3%)", [{followers: 12400}, {change: 0.03}])` returns `[]`.
  - With `[{followers: 12000}]` the same text returns `["12.4K", "3%"]`.
  - "Top 3 posts in 2026" returns `[]`.
  - The report job with a scripted provider that writes an untraced number twice ends with the report saved, a warning at the top and a retry recorded.
  - Partner and me audiences send different system prompts (assert on a phrase).
  - The "Data used" section lists every query the model ran.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add report job with number tracing and export".

### Task 17: Instagram, TikTok and Rednote connectors

**Files:**
- Create: `server/connectors/instagram.ts`, `server/connectors/tiktok.ts`, `server/connectors/rednote.ts`
- Modify: `server/connectors/index.ts`
- Test: `tests/connectors/builtins.test.ts`

**Interfaces:**
- Consumes: `defineConnector`, `AnalyticsRecord` (Task 6).
- Produces three connectors with an `analytics.read` capability, playbook only (no `run()` yet; deterministic extraction is added later from captured fixtures).
  - **Instagram:** domains `instagram.com`; loginUrl `https://www.instagram.com/accounts/login/`; account kind `creator`. The playbook covers professional dashboard insights and per-post insights.
  - **TikTok:** domains `tiktok.com`; TikTok Studio analytics (`https://www.tiktok.com/tiktokstudio`).
  - **Rednote:** domains `xiaohongshu.com`; creator center (`https://creator.xiaohongshu.com`). The playbook is in English and names the Chinese labels to look for (粉丝数, 观看, 点赞, 收藏, 评论, 分享, 笔记).
  - Each playbook says which window control to use and to record one `account` record plus one `post` record per post published since `since` and refreshed since `refreshSince`.

- [ ] **Step 1: Write the failing test.** For every built-in connector:
  - `defineConnector` accepts it.
  - Its `loginUrl` and every `startUrls` host pass its own policy `checkUrl`.
  - The playbook mentions the `record` tool.
  - `analytics.read` has `access: "read"` and empty `allowTypeInto`.
- [ ] **Step 2:** Run it and confirm it fails.
- [ ] **Step 3:** Implement. Write `checkSignedIn` from the visible signs of being signed in, such as a profile link or the absence of a login form. Write the playbooks.
- [ ] **Step 4:** Run it and confirm it passes.
- [ ] **Step 5:** Commit: "Add Instagram, TikTok and Rednote connectors".

### Task 18: LinkedIn and X connectors

**Files:**
- Create: `server/connectors/linkedin.ts`, `server/connectors/x.ts`
- Modify: `server/connectors/index.ts`
- Test: extend `tests/connectors/builtins.test.ts`

**Interfaces:**
- **LinkedIn:** domains `linkedin.com`.
  - `listAccounts` returns the personal profile (`kind: "personal"`) plus every company page the user administers (`kind: "company_page"`, discovered from the "Pages" section of the user's admin view).
  - `startUrls(account)` gives the personal analytics pages for the personal profile, and `https://www.linkedin.com/company/<externalId>/admin/analytics/` for a page.
  - The playbook branches on `account.kind`.
- **X:** domains `x.com`.
  - The account is personal.
  - The playbook says there is no analytics dashboard on this account type. It should read followers from the profile and each post's visible counts (views, likes, reposts → shares, replies → comments, bookmarks → saves) from the profile's posts list. `reach` and `impressions` stay unset.

- [ ] **Step 1: Write the failing tests:**
  - Extend the built-ins test to cover both connectors.
  - LinkedIn `startUrls({ kind: "company_page", externalId: "123", ... })` contains `/company/123/admin/analytics/`.
  - The X playbook says impressions are not available.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run them and confirm they pass.
- [ ] **Step 5:** Commit: "Add LinkedIn and X connectors".

### Task 19: UI: shell, Models, Connectors, Settings

**Files:**
- Create: `web/api.ts`, `web/App.tsx` (nav), `web/pages/Models.tsx`, `web/pages/Connectors.tsx`, `web/pages/Settings.tsx`, `server/routes/settings.ts`
- Test: `tests/routes/settings.test.ts`

**Interfaces:**
- Consumes: the routes from Tasks 5, 11 and 16.
- Produces:
  - `GET/PUT /api/settings` (zod-validated `Settings`).
  - Pages:
    - **Models:** list, add (provider-specific fields), test, delete.
    - **Connectors:** status dot, Sign in, Check, mode select, an include toggle per account, LinkedIn pages listed under LinkedIn.
    - **Settings:** backfill and refresh days, weekly collect.
  - Plain CSS with light and dark modes; no component library. *(Builder's call.)*
  - Weekly collect: `server/index.ts` checks every minute while the app is running and starts a collect when the weekday and hour match and none has run that day.

- [ ] **Step 1: Write the failing tests:**
  - `PUT /api/settings` with `backfillDays: 0` returns 400 (the minimum is 7; the maximum for `backfillDays` is 365).
  - A round trip of valid settings works.
- [ ] **Step 2:** Run them and confirm they fail.
- [ ] **Step 3:** Implement the routes and pages.
- [ ] **Step 4:** Run `npm test` and `npm run build` and confirm both pass. Then run `npm run dev`, open the app in the browser preview, and check the following, with no console errors:
  - adding an Anthropic model and pressing Test shows ok
  - the Connectors page lists five connectors
  - Settings saves
- [ ] **Step 5:** Commit: "Add models, connectors and settings UI".

### Task 20: UI: Dashboard, Runs, Reports, Topics

**Files:**
- Create: `web/pages/Dashboard.tsx`, `web/pages/Runs.tsx`, `web/pages/RunView.tsx`, `web/pages/Reports.tsx`, `web/pages/ReportView.tsx`, `web/pages/Topics.tsx`

**Interfaces:**
- Consumes: the routes from Tasks 10, 13, 14 and 16.
- Produces the pages from the spec's UI sketch:
  - **Dashboard:** connector status, last collected time, post count, account count, Collect now, the report request box with model, audience and saved-request selects, recent runs.
  - **RunView:** one column per worker with status. It shows a live step log over SSE (`EventSource`), the latest screenshot, refusals highlighted, tokens and Stop.
  - **ReportView:** the rendered markdown, the warning block styled distinctly, downloads for .md and .pdf, and "Save this request".
  - **Topics:** the topic list with accept and reject for suggestions, and a filterable post table whose tags can be edited inline.

- [ ] **Step 1:** Run `npm run build`. Expected: pass.
- [ ] **Step 2:** Check the pages against a seeded DB in the browser preview. Seed with a script, `scripts/seed-demo.ts`, that writes two accounts, 20 posts and topics into a temp `AGENT_HUB_HOME`. Check that:
  - the Dashboard shows the counts
  - the Topics table filters by topic and saves an edited tag
  - a report run with a real model streams steps in RunView, and the PDF downloads
- [ ] **Step 3:** Commit: "Add dashboard, runs, reports and topics UI".

### Task 21: End-to-end on the real sites

**Files:**
- Modify: connector playbooks, as runs show.
- Create: `tests/fixtures/private/<connector>/*.html` (gitignored), saved from real runs for later deterministic `run()` work.

- [ ] **Step 1:** Yujian adds the models in the UI and signs in to each site in the agent's Chrome window. Press Check on each connector. Expected: all five show signed in; LinkedIn lists the personal profile plus the managed pages.
- [ ] **Step 2:** Run a collect, then look at each worker's log, the stored rows and the actual site side by side. Expected for each connector:
  - the follower count matches the site
  - three spot-checked posts match the site's numbers
  - there are no refusals for legitimate navigation
  - Fix playbooks and rerun until this holds.
- [ ] **Step 3:** Run "Top LinkedIn posts about <one of Yujian's topics>, last 90 days" twice, once with audience me and once with partner. Expected:
  - no untraced-number warning
  - the partner version has no suggestions
  - the "Data used" section is present
  - X impressions are reported as unavailable where relevant
- [ ] **Step 4:** Run a second collect the next day. Expected: no duplicate posts, new metric snapshots, `sinceLastCollect` populated.
- [ ] **Step 5:** Commit: "Tune connector playbooks from real runs".
