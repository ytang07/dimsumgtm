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

Turns sources into a carousel, a one-page infographic and an animated-diagram video, in three places:

1. **Library:** add a blog URL, an arXiv link, or upload PDF, Markdown, text or images.
2. **Studio:** pick sources and start. It checks in with you on the angle and the script. Then it makes the carousel, plans the infographic and diagrams from the approved script, and shows everything at a final review. Tick "Check in after the carousel" to look at the carousel before the other two are made.
3. **Style guide:** a brand kit built from your logo, and rules it remembers from your comments.

**Formats and sizes.** A project makes all three by default; untick what you don't want.

| Size | For | Carousel | Infographic | Video |
|---|---|---|---|---|
| 4:5 | Instagram, LinkedIn | yes | yes | yes |
| 3:4 | RedNote | yes | yes | yes |
| 9:16 | YouTube Shorts | | | yes |
| Square, Landscape | | yes | | |

**Carousel rules.** A one-column list has 3 points, and 4 points go in a 2×2 grid. A comparison that fills less than 60% of its slide gets a "My take" box underneath. Every cover leads with your headshot; upload it under Style guide → Brand kit.

**Infographic.** One page per size that sums up the carousel: a title band, 3 or 4 points with their sources, an optional stat and take, and your handle.

**Diagram posts.** Each diagram (up to five per source) is also a post of its own: a cover with your face and why it matters, one slide per step building the diagram up, and a closing slide with the answer. The strongest diagram's build-up also goes inside the main carousel, after the slide it explains. Diagram slides give most of the space to the diagram, with smaller text. Each post has its own PDF and its own video.

**Animated diagrams.** One video per diagram. A source's own figure (an architecture, a pipeline, a loop) is redrawn as boxes and arrows in your brand colors; without one, a flow is built from the text. Every box label is checked against the figure and the sources, and a vision model compares each redraw with the original. Each diagram builds up step by step with a caption, and the video ends on your handle. The MP4 is made at each video size; each diagram's GIF is made at the first feed size (about 720 px, 12 fps, under 15 MB where possible). Speed, entrances, transitions and the travelling highlight follow Animation in the style guide.

**Voiceover.** The diagram videos are narrated in your ElevenLabs voice clone. The narration (an intro, a line per step, an outro) is written with the diagrams at the script check-in, given a StoryScope pass (causal chain, one question and its answer, no closing moral), and shown there for you to edit. Nothing is voiced until you approve. Each line is voiced separately, so every step lasts as long as you speak; every video carries the narration, and each diagram gets an MP3. Set the voice ID, model or turn it off under Style guide → Voiceover. The key is `ELEVENLABS_API_KEY` in `.env.local` (or the project's `.env`, where `npx @elevenlabs/cli onboard init` puts it). Characters voiced are counted per project.

**Keeping them in step.** Redoing a slide marks the infographic and diagrams out of date; "Update infographic and diagrams" plans them again from the new script. Re-rendering re-makes them from their existing plan.

The first render downloads Remotion's Chrome Headless Shell once (about 140 MB, into `node_modules`). Rendering also fetches the built-in fonts from Google Fonts, so it needs the network.

**Remotion license:** free for individuals and for-profit companies of up to 3 people. A company of 4 or more needs a Remotion Company License. Re-check the terms before upgrading to Remotion 5.

## Development

`npm test` runs the suite. It needs Chrome, which it runs headless. `npm run typecheck` and `npm run build` should pass before committing. The design is in `docs/superpowers/specs/`, and the build plan is in `docs/superpowers/plans/`.

Not built yet: desktop-control mode (phase 3), and the rest of the content pipeline: Rednote video sources, Chinese translation and voiceover.
