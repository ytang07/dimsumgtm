# Agent Hub

A local control panel that signs in to your own social accounts in its own Chrome window, collects your analytics, tags posts by topic, and writes reports with Claude or Azure OpenAI.

Runs only on this Mac (bound to 127.0.0.1). Data lives in `~/.agent-hub/`.

## Start

```bash
npm install
cp .env.local.example .env.local   # add ANTHROPIC_API_KEY and/or AZURE_OPENAI_API_KEY
npm run dev                         # UI at http://127.0.0.1:5173
```

Or build once and run a single process at http://127.0.0.1:4317:

```bash
npm run build && npm start
```

Needs Google Chrome installed.

## First run

1. **Models:** add Claude (model ID `claude-opus-5-5`) or an Azure OpenAI deployment (endpoint, deployment name, API version). Press Test.
2. **Connectors:** press Sign in for each site. A separate Chrome window opens; sign in there by hand (2FA included), then press Check. LinkedIn lists your personal profile and the company pages you manage; untick any you don't want.
3. **Topics:** add the subjects you post about. Tagging uses this list; the model can suggest more, which you accept or reject.
4. **Dashboard:** press Collect now. The first run goes back 90 days and is paced slowly; watch it on the run page and stop it any time.
5. Write a request ("top LinkedIn posts about AI agents, last 90 days"), choose For me or For a partner, and press Write report. Download as Markdown or PDF, or save the request to re-run later.

## What the agent can and can't do

- It only visits each connector's own sites, and it never types.
- Clicks that would change your account (follow, like, post, message, edit, and their Chinese equivalents on Rednote) are blocked in code. Blocked attempts show in amber on the run page.
- Every number it saves must come from a page it opened in that run.
- Every number in a report must appear in that report's query results. Anything that doesn't is listed at the top of the report.
- Agent Hub never sees or stores your social media passwords; it keeps the Chrome profile in `~/.agent-hub/chrome-profile`.

Automated access is against most platforms' terms. Agent Hub keeps it slow and infrequent, but the risk to your accounts is yours.

## Try it without signing in

```bash
AGENT_HUB_HOME=/tmp/agent-hub-demo npx tsx scripts/seed-demo.ts
AGENT_HUB_HOME=/tmp/agent-hub-demo npm run dev
```

## Content studio

Turns sources into slides in three places:

1. **Library:** add a blog URL, an arXiv link, or upload PDF, Markdown, text or images.
2. **Studio:** pick sources and start. It checks in with you three times: the angle, the script, and a review. Outputs are PNG slides plus a PDF for each preset, and an animation (MP4 and GIF) at the first preset's size.
3. **Style guide:** a brand kit built from your logo, and rules it remembers from your comments.

The first render downloads Remotion's Chrome Headless Shell once (about 140 MB, into `node_modules`). Rendering also fetches the built-in fonts from Google Fonts, so it needs the network.

**Animation:** each slide holds long enough to read (3.5 to 9 seconds), its text enters in turn, and slides are joined by a transition. Speed, entrance, transition and whether key numbers pop in are set under Animation in the style guide, or by a comment such as "slower, no zoom". The GIF is about 720 px wide at 12 fps; one over 15 MB is made again at 540 px, then kept with a note. Untick "Also make an animation" on a new project to skip it, and use Make animation at check-in 3 to add one later. Redoing a slide makes the animation again in the background.

**Remotion license:** free for individuals and for-profit companies of up to 3 people. A company of 4 or more needs a Remotion Company License. Re-check the terms before upgrading to Remotion 5.

## Development

`npm test` runs the suite. It needs Chrome, which it runs headless. `npm run typecheck` and `npm run build` should pass before committing. The design is in `docs/superpowers/specs/`, and the build plan is in `docs/superpowers/plans/`.

Not built yet: desktop-control mode (phase 3), and the rest of the content pipeline: Rednote video sources, Chinese translation and voiceover.
