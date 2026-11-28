# Agent Hub — design

Date: 2026-11-27
Status: draft, awaiting approval

## Intent

A control panel that runs on Yujian's own Mac for starting and supervising agents that use a browser (and, as a fallback, the desktop). Agents run on interchangeable models (Claude and Azure OpenAI to start), and reach social media sites and creator tools through connectors.

The first job it has to do end to end: **sign in to my own social accounts, collect my analytics, and write a report.** The second job, designed later: **turn text into a PDF carousel, then an animation, then a voiced animation, and schedule it to post.**

It starts as a just-for-me local app. It should later be able to run two ways: installed by other people on their own machines, and hosted by Yujian with sign-up. v1 builds none of that, but must not paint itself into a corner (see "Seams for later").

## Goals (v1)

1. A local web UI (localhost only) for: models, connectors and their sign-in state, starting runs, watching a run live, stopping it, and reading reports.
2. Multiple models: add Claude and Azure OpenAI configurations, pick which one drives a given job.
3. One agent engine, provider-agnostic, that drives a real Chrome via Playwright. Desktop control is a fallback mode the same engine can use.
4. A connector format that site knowledge lives in, so adding a site is adding one module, not changing the engine.
5. Connectors for Instagram, Rednote (Xiaohongshu), TikTok, LinkedIn (personal + managed company pages) and X that read the signed-in user's own analytics.
6. A **collect** job: runs those connectors in parallel, normalizes the numbers, tags each post with topics, and stores everything.
7. A **report** job: answers a request written in plain words ("top LinkedIn posts about AI agents over the last 90 days, for a sponsor") with a segmented report built from the stored data. Many reports can come from one collection without visiting the sites again.

## Non-goals (v1)

- The content pipeline (carousel → animation → voiceover → scheduling), ElevenLabs and Beehiiv connectors. Phase 4; brainstormed separately. The connector format must accommodate them (a "tool" connector that uses an API).
- Multiple users, sign-in, hosting, packaging for others.
- Reading anyone else's accounts (competitors, trends). Only the user's own dashboards.
- Posting, liking, following, commenting, messaging. Nothing in v1 writes to any site.

## Anti-goals (a failure even if it "works")

- **The report states a number the agent didn't read.** Every figure must trace to a page it was read from in that run. Missing data is shown as missing, never estimated.
- **A read-only job takes an action on an account** (follow, like, post, send, delete, change a setting).
- **The app stores social media passwords.** The user signs in by hand in the agent's browser; the app only keeps the browser profile.
- **Pace that looks like a bot**: bursts of requests, crawling deep history, perfectly regular timing.
- **Secrets reaching the browser UI** (model API keys stay server-side).

## Constraints

- macOS, Node 20+ (26 installed), Google Chrome installed. Runs as `npm run dev` / `npm start`, bound to `127.0.0.1`.
- Lives in `~/Documents/workspace/agent-hub`. Unrelated to the SOEL repo.
- Platforms' terms generally prohibit automated access. The user accepts that risk for their own accounts at low volume. The design keeps volume low and human-paced, and lets any connector switch modes.
- What each site shows the user about their own accounts:
  - Instagram (creator account): full insights: reach, impressions, profile activity, per-post metrics.
  - X (regular account, no Premium): no account-level analytics dashboard. Each post's own counts (views, likes, reposts, replies, bookmarks) and the follower count are visible on the profile and post pages, so the X connector collects per-post counts and followers only. Reach and impressions for the window are `null`, and reports say so.
  - TikTok: TikTok Studio on the web shows analytics for all accounts.
  - LinkedIn: the personal profile (post impressions, followers, profile views) **and every company page the user administers** (page analytics: followers, visitors, post impressions and engagement). The connector discovers the managed pages, and the user picks which to include.
  - Rednote: the creator center (creator.xiaohongshu.com) shows note and follower data.
- **A platform can have more than one account** (LinkedIn already does). Data is keyed by platform + account throughout.

## Approaches considered

**A. TypeScript end to end (chosen).** Node backend with Playwright driving real Chrome, own agent loop with a provider adapter, SQLite, React UI. Later, Remotion for animation and HTML→PDF for carousels, so slides are components reused across PDF, video and UI. One language the user already works in. Costs more hand-written agent code than Python libraries would.

**B. Python backend + React UI.** Faster first agent via libraries like browser-use; better audio/video libraries. Two languages and runtimes; animation of slide-style content is clumsier than Remotion. Rejected.

**C. Claude Code / Claude Agent SDK + MCP servers with a thin UI.** Fastest demo, but the engine is Claude-only, which fights the Azure OpenAI requirement and makes packaging for others awkward. Rejected.

**Browser vs desktop control.** Desktop-only (every step a screenshot and a coordinate click) was considered and rejected as the default: slower, more tokens, can misread numbers from pixels, takes over the user's mouse and screen, one site at a time. Its one advantage, a browser with no automation fingerprint, is mostly obtained by driving the user's installed Chrome in a visible window with a persistent profile at human pace. **Decision: browser-first; desktop control as a per-connector fallback** for sites that block the automated browser, and for non-browser apps.

**One agent per site vs one engine + connectors.** Decision: one engine; site knowledge lives in connectors; agents are defined by job. A job fans out into one worker per connector so one site's failure doesn't sink the run.

## Architecture

```
web/ (React + Vite UI)  ──HTTP + SSE──▶  server/ (Fastify, one Node process)
                                            ├─ api/          routes for models, connectors, runs, reports
                                            ├─ engine/       agent loop, tool layer, policy
                                            ├─ providers/    anthropic.ts, azure-openai.ts
                                            ├─ runtime/      browser.ts (Playwright), desktop.ts
                                            ├─ connectors/   instagram, rednote, tiktok, linkedin, x
                                            ├─ jobs/         report.ts (later: publish.ts)
                                            └─ db/           SQLite via Drizzle
```

A single Node process serves the API, runs jobs in-process, and in production serves the built UI. Live run updates stream over Server-Sent Events. *(Builder's call: Fastify + Vite instead of Next.js, because long-running browser sessions don't survive Next.js dev reloads well.)*

Local data lives in `~/.agent-hub/`: `data.db`, `chrome-profile/`, `artifacts/` (screenshots, reports).

### Models

A model registry stored in SQLite: name, provider (`anthropic` | `azure-openai`), model or deployment name, endpoint and API version (Azure), and capability flags: `tools`, `vision`, `computerUse`. API keys come from `.env.local` (`ANTHROPIC_API_KEY`, `AZURE_OPENAI_API_KEY`), never stored in the DB or sent to the UI. The UI has a "Test" button per model that does a one-line round trip.

Provider adapter interface:

```ts
interface ModelProvider {
  generate(req: {
    system: string;
    messages: Message[];          // provider-neutral, incl. image parts
    tools: ToolSpec[];            // JSON-schema tools
    maxTokens: number;
  }): Promise<{ text?: string; toolCalls: ToolCall[]; usage: Usage; stop: StopReason }>;
  computerUse?: ComputerUseAdapter; // only when the model supports it
}
```

- Anthropic: Messages API with tool use; the computer-use tool for desktop mode. Default to the latest Claude models.
- Azure OpenAI: Responses API with function tools; the computer-use model for desktop mode where the user's Azure resource has it.
- Per-run usage (tokens, cost estimate) is recorded and shown.

### Agent engine

A loop: give the model the job instructions, the connector's playbook for this capability, and the tools; execute tool calls through the policy layer; feed results back; stop on `finish`, on a step or time budget, or when the user presses Stop. Every step (model message, tool call, result, screenshot) is written to `run_steps` and streamed to the UI.

**Browser tools** (default mode):
- `navigate(url)`
- `read_page()`: an accessibility-tree snapshot with element refs
- `click(ref)`, `scroll(direction)`, `select(ref, value)`
- `screenshot()`
- `wait(ms)`
- `record(data)`: hands extracted data back, validated against the capability's output schema; rejected records go back to the model with the validation error
- `finish(summary)`

Reading numbers from page text is preferred over screenshots; that's the "trace every number" rule in practice. `record` takes a `sourceUrl` per item, and the engine checks that URL was actually visited in this run.

**Desktop tools** (fallback mode): the provider's computer-use tool (screenshot, click at coordinate, type, key, scroll). macOS screenshots via `screencapture`, input via a native helper library. *(Builder's call which library.)* Desktop mode runs one worker at a time and the UI warns that it takes over the screen.

**Deterministic first, agent second.** A capability may include a `run()` function with known selectors that extracts data directly. The engine tries it first; if it throws or its output fails the schema, the model-driven loop takes over with the playbook. This keeps routine runs cheap and lets the agent cope when a site changes.

### Browser runtime

Playwright `launchPersistentContext` with `channel: "chrome"` (the installed Chrome), `headless: false`, profile at `~/.agent-hub/chrome-profile`. One browser, one profile; parallel workers are separate tabs. Human pacing: a randomized 1.5–5 s delay between actions, plus each connector's own limits.

**Sign-in:** the Connectors page shows each site's status (signed in / signed out / unknown) from the connector's `checkSignedIn()`. "Sign in" opens the site's login page in the agent's Chrome window; the user signs in by hand (including 2FA); the app re-checks. No credentials pass through the app.

### Policy layer (enforced in code, not just prompts)

- **Domain allowlist:** a tool call to a URL outside the connector's `domains` is refused.
- **Action policy per capability:** `read` capabilities may navigate, read, click and scroll, but `click` is refused on elements whose accessible name or role matches a denylist (follow, like, post, share, send, delete, message, comment, subscribe, buy, save settings, and their Chinese equivalents for Rednote). `type` is unavailable in `read` capabilities except into a search or date-range field the connector explicitly allows.
- **Limits:** `maxSteps`, `maxMinutes`, `maxPages` per capability; the run stops cleanly when exceeded.
- **Approvals:** any refused-but-plausible action is logged as a refusal, and the run continues. (In phase 4, write capabilities will pause for user approval in the UI.)

### Connector format

```ts
export default defineConnector({
  id: "instagram",
  name: "Instagram",
  kind: "site",                       // "site" | "tool" (API-based, e.g. ElevenLabs later)
  domains: ["instagram.com", "www.instagram.com"],
  modes: ["browser", "desktop"],      // "api" too when available
  defaultMode: "browser",
  auth: { loginUrl: "...", checkSignedIn: async (page) => boolean },
  limits: { minDelayMs: 1500, maxPages: 40 },
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: ["..."],
      playbook: "Markdown instructions for the model: where the numbers are, what each label means, the date range to pick.",
      output: AnalyticsSchema,         // zod
      run: async (ctx) => { /* optional deterministic extraction */ },
      allowTypeInto: [],               // field descriptions where typing is allowed
    },
  },
});
```

The user can switch a connector's mode in the UI (browser ↔ desktop). Connectors are plain modules in `server/connectors/`. Loading third-party connectors from outside the repo is a later concern; the format stays self-contained so that's possible.

### Collect job

1. The user picks the connectors and accounts to include (default: all signed in; LinkedIn lists the personal profile plus each managed page).
2. One worker per account runs `analytics.read` in parallel tabs.
3. **First run backfills the last 90 days; later runs only collect what's new since the last run**, plus refreshed counts for posts from the last 30 days, since those are still changing. *(Builder's call; the depth is a setting.)* Backfilling is the slowest, most bot-looking part, so it's paced more slowly than routine runs.
4. Results are normalized into:
   - `accounts`: platform, account id, handle, kind (personal | company page | creator)
   - `account_snapshots`: account, captured_at, followers, followers_change (if the site shows it), profile views, reach or impressions for the window
   - `posts`: account, post URL, published_at, format (image, carousel, video, text, article…), **full caption or text** (stored locally; needed for topics)
   - `post_metric_snapshots`: post, captured_at, views/impressions, likes, comments, shares, saves, plus a per-platform `extra` JSON. Snapshots over time show how a post grew.
   - Fields a site doesn't offer are `null`.
5. **Topic tagging:** after collection, the model tags each new post with topics from the caption or text. Topics come from a list the user maintains in the UI (e.g. "AI agents", "hiring", "events"). The model may also *suggest* new topics, which the user accepts or rejects; unaccepted suggestions are never used in reports. Each tag stores whether the model or the user set it, and the user can fix tags by hand. Posts with no usable text (a video with no caption) are tagged "untagged", not guessed.

### Report job

1. The user writes a request in a text box and picks a model and an **audience**:
   - **For me:** includes commentary, comparisons and suggestions.
   - **For a partner:** only what was asked for, plain neutral tone, no internal notes or suggestions. Accounts and posts not in scope are left out entirely.
2. The model can't see the database directly. It works through query tools that return rows:
   - `query_posts({ platforms, accounts, topics, formats, from, to, sortBy, limit })`, where `sortBy` is a metric or engagement rate
   - `segment_posts({ by: "topic" | "platform" | "account" | "format" | "week", filters, metric })`: totals, medians and counts per segment
   - `account_summary({ accounts, from, to })`
3. Every number in the report must come from a tool result in that report's run. The engine keeps the tool results, and the rendered report shows a "Data used" section listing the queries and the time of the last collection. If a request needs data that wasn't collected (impressions on X, say), the report says so rather than leaving it out silently.
4. **Default request** when the box is empty: top posts overall and by topic for the last 28 days, followers and change for each account, and the platform comparison.
5. **Saved requests:** any request can be saved and re-run later, e.g. a monthly sponsor report.
6. Output: shown in the Reports page; exportable as Markdown and PDF (Playwright prints the HTML).

Running on a schedule: v1 has "Collect now" plus an optional weekly collect, which runs only while the app is open.

### UI

```
┌ Agent Hub ─────────────────────────────────────────────────┐
│ Dashboard │ Runs │ Reports │ Connectors │ Models │ Settings │
├────────────────────────────────────────────────────────────┤
│ Connectors        Instagram ● signed in   Rednote ○ sign in │
│                   TikTok    ● signed in   LinkedIn ● …  X ● │
│ Last collected: Nov 20 · 412 posts · 6 accounts [Collect now]│
│ ┌ Report request ────────────────────────────────────────┐ │
│ │ Top LinkedIn posts about AI agents, last 90 days        │ │
│ └─────────────────────────────────────────────────────────┘ │
│ model: Claude ▾  audience: For me ▾  [Saved ▾]  [Write report]│
│ Recent runs   #12 collect running 3/6  2m  [view] [stop]    │
│               #11 report  done  Nov 20        [open]        │
└────────────────────────────────────────────────────────────┘
Topics page: the topic list, suggested topics to accept or reject,
and a post table with filters, where tags can be fixed by hand.
Run view: a worker per site with status, a step log (model thought,
tool call, result), the latest screenshot, refusals highlighted, tokens/cost.
```

### Data model (SQLite)

`models`, `connector_settings` (mode, enabled), `runs` (job, model, status, started/finished, usage), `run_workers` (run, account, status, error), `run_steps` (worker, n, kind, payload JSON, screenshot path), `accounts`, `account_snapshots`, `posts`, `post_metric_snapshots`, `topics` (name, status: active | suggested | rejected), `post_topics` (post, topic, set_by: model | user), `reports` (run, request, audience, markdown, queries JSON, created_at), `saved_requests`, `schedules`.

## Seams for later

- **Hosted, multi-user:** every table that holds user data gets a `user_id` from day one (a single fixed local user in v1). Storage sits behind Drizzle so SQLite can be swapped for Postgres. Secrets go through a `Secrets` interface (`.env.local` now, a proper store later). The browser runtime sits behind an interface so a hosted version can run remote browsers per user.
- **Others installing it:** the connector format is self-contained; config lives in `~/.agent-hub`, not in the repo.
- **Content pipeline (phase 4):** `kind: "tool"` connectors for ElevenLabs and Beehiiv; `write` capabilities that pause for approval; a `publish` capability per site that uses the site's own scheduler.

## Phases

1. **Foundation:** UI shell, model registry with both providers, browser runtime and sign-in flow, connector format, engine with policy layer, run viewer.
2. **Collect and report:** five analytics connectors (LinkedIn with company pages), normalization, storage, topic tagging and the Topics page, query tools, report writing with audiences and saved requests, Markdown and PDF export.
3. **Desktop fallback:** computer-use mode in the engine, a per-connector mode switch.
4. **Content pipeline:** separate design.

## Testing

- Unit: the policy layer (allowlist, click denylist, limits), schema validation and `record` source checks, normalization, query and segment tools, the check that every number in a report appears in that report's tool results, provider adapters against recorded responses.
- Connector fixtures: saved HTML of each analytics page (captured from the user's own runs, stored locally, gitignored) to test `run()` extraction without hitting sites.
- One manual end-to-end run per connector against the real site before calling phase 2 done.

## Left to the builder

The desktop-input library, UI component library and styling, exact pacing numbers, prompt wording, the PDF report styling, the port number, how engagement rate is defined per platform (documented in the report's "Data used" section).
